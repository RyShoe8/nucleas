import { listGoogleAdsAccounts } from '@/lib/capabilities/adapters/googleAds';
import mongoose, { Types } from 'mongoose';
import { MetricSnapshot, MetricSiteSnapshot, MetricSyncState } from '@/lib/models/Metric';
import { METRICS } from '@/lib/metrics/catalog';
import { ExternalResource, IntegrationConnection, IntegrationSecret } from '@/lib/models/Integration';
import { openSecret } from '@/lib/security/secretBox';
import { getCompanyProfile, isCompanyManager, listCompanyProfiles, type CompanyViewer } from '@/lib/companies/companyProfile';
import { listGa4Properties, listGscSites } from '@/lib/integrations/google/connectGoogle';
import { refreshGoogleAccessToken } from '@/lib/capabilities/adapters/google';
import { listAhrefsProjects } from '@/lib/capabilities/adapters/ahrefs';
import { listAdManagerNetworks, networkPinId } from '@/lib/capabilities/adapters/admanager';
import { siteKey } from '@/lib/companies/productionDomain';
import { listAdSenseSites } from '@/lib/capabilities/adapters/adsense';
import { CapabilityError, type CapabilityRunContext } from '@/lib/capabilities/types';

/**
 * Lets a manager pin which provider resource (GA4 property, Search Console site, Ahrefs project)
 * belongs to a company when domain matching couldn't decide. Candidates come only from what a
 * connected account can actually see; a pin is validated against that list.
 */

type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

/**
 * shared: one resource can serve several companies (an Ad Manager network), so each company keeps its own choice of it
 * and choosing it never takes it from another company. legacyTypes: older kinds of choice replaced when this is chosen.
 */
export const PINNABLE: Record<string, { resourceType: string; secretProvider: string; noun: string; shared?: boolean; legacyTypes?: string[] }> = {
  googleads: { resourceType: 'customer', secretProvider: 'google', noun: 'Google Ads customer account', shared: true },
  ga4: { resourceType: 'property', secretProvider: 'google', noun: 'Analytics property' },
  gsc: { resourceType: 'site', secretProvider: 'google', noun: 'Search Console site' },
  ahrefs: { resourceType: 'project', secretProvider: 'ahrefs', noun: 'Ahrefs project' },
  admanager: { resourceType: 'network', secretProvider: 'google', noun: 'Ad Manager network', shared: true, legacyTypes: ['site'] },
  adsense: { resourceType: 'site', secretProvider: 'google', noun: 'AdSense site' },
};

export interface PinCandidate {
  externalId: string;
  label: string;
  detail?: string;
  /** Websites this resource serves (Ad Manager network sites), canonical hosts. */
  sites?: string[];
  /** Company this resource is currently pinned to, if any. */
  pinnedTo?: { companyId: string; name: string };
}

export interface PinAccount {
  secretId: string;
  accountHint: string;
  candidates: PinCandidate[];
  error?: string;
}

export interface PinOptions {
  provider: string;
  noun: string;
  pinned?: { externalId: string; label?: string };
  accounts: PinAccount[];
  selected?: { externalId: string; label?: string }[];
  secretId?: string;
}

async function candidatesFor(provider: string, credential: string, fetchImpl: FetchLike): Promise<Omit<PinCandidate, 'pinnedTo'>[]> {
  if (provider === 'googleads') {
    return listGoogleAdsAccounts(fetchImpl, await refreshGoogleAccessToken(credential, fetchImpl));
  }
  if (provider === 'admanager') {
    const token = await refreshGoogleAccessToken(credential, fetchImpl);
    // Networks by name and code: a network's name often has nothing to do with the websites it serves.
    return (await listAdManagerNetworks(fetchImpl, token)).map((n) => ({
      externalId: n.name,
      label: n.displayName,
      detail: `Network ${n.code}${n.sites.length ? ` · ${n.sites.length} site${n.sites.length === 1 ? '' : 's'}: ${n.sites.slice(0, 6).join(', ')}${n.sites.length > 6 ? '…' : ''}` : ' · no sites set up'}`,
      sites: n.sites,
    }));
  }
  if (provider === 'adsense') {
    const token = await refreshGoogleAccessToken(credential, fetchImpl);
    return (await listAdSenseSites(fetchImpl, token)).map((s) => ({ externalId: s.name, label: s.domain, detail: s.account.replace('accounts/', '') }));
  }
  if (provider === 'ga4' || provider === 'gsc') {
    const token = await refreshGoogleAccessToken(credential, fetchImpl);
    if (provider === 'ga4') {
      return (await listGa4Properties(fetchImpl, token, { includeHosts: false })).map((p) => ({ externalId: p.id, label: p.displayName, detail: `Property ${p.id}` }));
    }
    return (await listGscSites(fetchImpl, token)).map((s) => ({ externalId: s.siteUrl, label: s.siteUrl, detail: s.permissionLevel }));
  }
  const ctx = { access: { credential }, fetch: fetchImpl } as unknown as CapabilityRunContext;
  return (await listAhrefsProjects(ctx)).map((p) => ({ externalId: String(p.project_id), label: p.project_name, detail: p.url }));
}

function errorText(err: unknown): string {
  if (err instanceof CapabilityError) return err.message;
  return err instanceof Error ? err.message.slice(0, 200) : 'Could not list resources.';
}

export async function listPinOptions(viewer: CompanyViewer, companyId: string, provider: string, fetchImpl: FetchLike = fetch): Promise<PinOptions | null> {
  const spec = PINNABLE[provider];
  if (!spec || !isCompanyManager(viewer)) return null;
  const profile = await getCompanyProfile(viewer, companyId);
  if (!profile) return null;

  const stored = await ExternalResource.findOne({ organizationId: viewer.organizationId, companyId: new Types.ObjectId(companyId), provider, resourceType: spec.resourceType })
    .select('externalId label')
    .lean<{ externalId: string; label?: string }>();
  // A shared resource is stored per company; show it by its own id.
  const pinned = stored && spec.shared ? { ...stored, externalId: stored.externalId.replace(/@[a-f0-9]{24}$/, '') } : stored;

  const secrets = await IntegrationSecret.find({ organizationId: viewer.organizationId, provider: spec.secretProvider }).select('+sealed hint').lean<
    { _id: Types.ObjectId; sealed: string; hint?: string }[]
  >();

  const existingPins = await ExternalResource.find({ organizationId: viewer.organizationId, provider, resourceType: spec.resourceType })
    .select('externalId companyId')
    .lean<{ externalId: string; companyId: Types.ObjectId }[]>();
  // Resolved names (hub project for owned companies), never the stale copied Client name.
  const names = new Map((await listCompanyProfiles({ ...viewer, role: 'Administrator' })).map((c) => [c.id, c.name]));
  const pinMap = new Map(existingPins.map((p) => [p.externalId, { companyId: String(p.companyId), name: names.get(String(p.companyId)) ?? 'another company' }]));

  const accounts: PinAccount[] = [];
  for (const secret of secrets) {
    const account: PinAccount = { secretId: String(secret._id), accountHint: secret.hint ?? spec.secretProvider, candidates: [] };
    try {
      const credential = openSecret(`integration:${spec.secretProvider}`, secret.sealed);
      account.candidates = (await candidatesFor(provider, credential, fetchImpl))
        .map((c) => {
          const owner = spec.shared ? undefined : pinMap.get(c.externalId);
          return owner && owner.companyId !== companyId ? { ...c, pinnedTo: owner } : c;
        })
        .sort((a, b) => a.label.localeCompare(b.label));
    } catch (err) {
      account.error = errorText(err);
    }
    accounts.push(account);
  }
  const selected = provider === 'ga4' ? await ExternalResource.find({ organizationId: viewer.organizationId, companyId, provider, resourceType: 'property' }).select('externalId label').lean<{ externalId: string; label?: string }[]>() : undefined;
  const connection = provider === 'ga4' ? await IntegrationConnection.findOne({ organizationId: viewer.organizationId, companyId, provider }).select('secretId').lean<{ secretId?: Types.ObjectId }>() : undefined;
  return { provider, noun: spec.noun, pinned: pinned ?? undefined, accounts, selected, secretId: connection?.secretId?.toString() };
}

export type PinResult = { ok: true; label: string } | { ok: false; status: 400 | 403 | 404 | 409; error: string };

export async function pinResource(
  viewer: CompanyViewer,
  companyId: string,
  provider: string,
  input: { secretId: string; externalId: string; move?: boolean },
  fetchImpl: FetchLike = fetch
): Promise<PinResult> {
  const spec = PINNABLE[provider];
  if (!spec) return { ok: false, status: 400, error: 'This integration has nothing to pin.' };
  if (!isCompanyManager(viewer)) return { ok: false, status: 403, error: 'Only managers can change integrations.' };
  const options = await listPinOptions(viewer, companyId, provider, fetchImpl);
  if (!options) return { ok: false, status: 404, error: 'Company not found.' };

  const account = options.accounts.find((a) => a.secretId === input.secretId);
  const candidate = account?.candidates.find((c) => c.externalId === input.externalId);
  if (!account || !candidate) return { ok: false, status: 400, error: `That ${spec.noun} is not visible to the connected account.` };
  if (candidate.pinnedTo && !input.move) {
    return { ok: false, status: 409, error: `Already pinned to ${candidate.pinnedTo.name}. Confirm to move it here.` };
  }

  const companyObjectId = new Types.ObjectId(companyId);
  if (spec.shared) {
    // Each company keeps its own choice; older kinds of choice (a single Ad Manager site) give way to it.
    const storedId = networkPinId(candidate.externalId, companyId);
    await ExternalResource.deleteMany({
      organizationId: viewer.organizationId,
      companyId: companyObjectId,
      provider,
      $or: [{ resourceType: spec.resourceType, externalId: { $ne: storedId } }, { resourceType: { $in: spec.legacyTypes ?? [] } }],
    });
    await ExternalResource.updateOne(
      { organizationId: viewer.organizationId, provider, resourceType: spec.resourceType, externalId: storedId },
      { $set: { companyId: companyObjectId, label: candidate.label, canonicalType: 'Company', canonicalId: companyObjectId, lastSyncedAt: new Date() } },
      { upsert: true }
    );
  } else {
  // One pinned resource per company/provider: drop the previous pin, then claim this one.
  await ExternalResource.deleteMany({
    organizationId: viewer.organizationId,
    companyId: companyObjectId,
    provider,
    resourceType: spec.resourceType,
    externalId: { $ne: candidate.externalId },
  });
  await ExternalResource.updateOne(
    { organizationId: viewer.organizationId, provider, resourceType: spec.resourceType, externalId: candidate.externalId },
    { $set: { companyId: companyObjectId, label: candidate.label, canonicalType: 'Company', canonicalId: companyObjectId, lastSyncedAt: new Date() } },
    { upsert: true }
  );
  }

  // Websites the network already serves are ticked to start with, when none are ticked yet; the manager can change them.
  const profile = spec.shared ? await getCompanyProfile(viewer, companyId) : null;
  const served = new Set((candidate.sites ?? []).map((s) => siteKey(s)));
  const startingSites = profile ? profile.websites.filter((w) => served.has(siteKey(w))) : [];

  // Company-scoped connections adopt the chosen account; shared (org) accounts stay as they are.
  if (spec.secretProvider === 'google') {
    // Google-backed integrations (GA4, Search Console, AdSense) adopt the chosen Google account.
    await IntegrationConnection.updateOne(
      { organizationId: viewer.organizationId, companyId: companyObjectId, provider },
      {
        $set: {
          status: 'connected',
          secretId: new Types.ObjectId(account.secretId),
          credentialHint: account.accountHint,
          accountLabel: candidate.label,
          connectedByUserId: new Types.ObjectId(viewer.userId),
          lastVerifiedAt: new Date(),
        },
        $setOnInsert: { scope: 'company', source: 'manual', grantedScopes: [] },
        $unset: { lastError: '' },
        $inc: { revision: 1 },
      },
      { upsert: true }
    );
    if (startingSites.length) {
      await IntegrationConnection.updateOne(
        { organizationId: viewer.organizationId, companyId: companyObjectId, provider, $or: [{ sites: { $exists: false } }, { sites: { $size: 0 } }] },
        { $set: { sites: startingSites } }
      );
    }
  }
  if (provider === 'admanager') {
    await IntegrationConnection.updateOne({ organizationId: viewer.organizationId, companyId: companyObjectId, provider }, { $unset: { gamDemand: '' } });
    const { refetchSiteHistory } = await import('@/lib/metrics/siteHistory');
    await refetchSiteHistory(viewer.organizationId, companyObjectId);
  }
  return { ok: true, label: candidate.label };
}

/** Atomic selection from one authorized account. Never silently takes another company's property. */
export async function pinAnalyticsProperties(viewer: CompanyViewer, companyId: string, input: { secretId: string; externalIds: string[] }, fetchImpl: FetchLike = fetch): Promise<PinResult> {
  if (!isCompanyManager(viewer)) return { ok: false, status: 403, error: 'Only managers can change integrations.' };
  const ids = [...new Set(input.externalIds)];
  if (!ids.length || ids.length > 30 || ids.some(id => !/^\d+$/.test(id))) return { ok: false, status: 400, error: 'Choose between 1 and 30 Analytics properties.' };
  const options = await listPinOptions(viewer, companyId, 'ga4', fetchImpl);
  if (!options) return { ok: false, status: 404, error: 'Company not found.' };
  const account = options.accounts.find(a => a.secretId === input.secretId);
  const candidates = ids.map(id => account?.candidates.find(c => c.externalId === id));
  if (!account || candidates.some(c => !c)) return { ok: false, status: 400, error: 'Every selected property must be visible to the selected Google account.' };
  if (candidates.some(c => c?.pinnedTo)) return { ok: false, status: 409, error: 'A selected property belongs to another company. Remove that selection before saving.' };
  const companyObjectId = new Types.ObjectId(companyId);
  const label = candidates.map(c => c!.label).join(' · ');
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      // Serialize changes to the connection and recheck ownership inside the transaction.
      await IntegrationConnection.updateOne({ organizationId: viewer.organizationId, companyId: companyObjectId, provider: 'ga4' }, {
        $set: { status: 'connected', secretId: new Types.ObjectId(input.secretId), credentialHint: account.accountHint, accountLabel: label, planLimited: false, connectedByUserId: new Types.ObjectId(viewer.userId), lastVerifiedAt: new Date() },
        $setOnInsert: { scope: 'company', source: 'manual', grantedScopes: [] }, $unset: { lastError: '' }, $inc: { revision: 1 },
      }, { upsert: true, session });
      const conflict = await ExternalResource.exists({ organizationId: viewer.organizationId, provider: 'ga4', resourceType: 'property', externalId: { $in: ids }, companyId: { $ne: companyObjectId } }).session(session);
      if (conflict) throw new Error('Property ownership changed. Refresh the selection.');
      for (const candidate of candidates) await ExternalResource.updateOne({ organizationId: viewer.organizationId, provider: 'ga4', resourceType: 'property', externalId: candidate!.externalId }, { $set: { companyId: companyObjectId, label: candidate!.label, canonicalType: 'Company', canonicalId: companyObjectId, lastSyncedAt: new Date() } }, { upsert: true, session });
      await ExternalResource.deleteMany({ organizationId: viewer.organizationId, companyId: companyObjectId, provider: 'ga4', resourceType: 'property', externalId: { $nin: ids } }, { session });
      // Old totals and host rows describe the old selection, not the new one.
      const metricKey = { $in: METRICS.filter(m => m.provider === 'ga4').map(m => m.key) };
      await MetricSnapshot.deleteMany({ organizationId: viewer.organizationId, companyId: companyObjectId, metricKey }, { session });
      await MetricSiteSnapshot.deleteMany({ organizationId: viewer.organizationId, companyId: companyObjectId, metricKey }, { session });
      await MetricSyncState.updateOne({ organizationId: viewer.organizationId, companyId: companyObjectId }, { $pull: { backfilledCapabilities: 'analytics.traffic.read' }, $unset: { lastRunAt: '' } }, { session });
    });
  } catch (error) {
    if (error instanceof Error && error.message === 'Property ownership changed. Refresh the selection.') return { ok: false, status: 409, error: error.message };
    throw error;
  } finally { await session.endSession(); }
  return { ok: true, label };
}
