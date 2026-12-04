import { Types } from 'mongoose';
import { ExternalResource, IntegrationConnection, IntegrationSecret } from '@/lib/models/Integration';
import { sealSecret } from '@/lib/security/secretBox';
import { domainFromProject } from '@/lib/companies/ownedCompanies';
import { listAdManagerNetworks, networkPinId } from '@/lib/capabilities/adapters/admanager';
import { siteKey } from '@/lib/companies/productionDomain';
import { listAdSenseSites } from '@/lib/capabilities/adapters/adsense';
import { isCompanyManager, listCompanyProfiles, type CompanyViewer } from '@/lib/companies/companyProfile';

type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

export interface Ga4Property {
  id: string;
  displayName: string;
  hosts: string[];
}
export interface GscSite {
  siteUrl: string;
  permissionLevel: string;
}

const TIMEOUT_MS = 15_000;

async function googleJson<T>(fetchImpl: FetchLike, url: string, accessToken: string): Promise<T> {
  const res = await fetchImpl(url, {
    headers: { authorization: `Bearer ${accessToken}`, accept: 'application/json' },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`Google API ${new URL(url).hostname} returned ${res.status}`);
  return (await res.json()) as T;
}

function hostOf(uri: string | undefined): string | undefined {
  return uri ? domainFromProject({ url: uri }) : undefined;
}

/** Follow every page; never silently report a truncated resource list as complete. */
async function googlePages<T>(fetchImpl: FetchLike, base: string, accessToken: string, items: (page: T) => unknown[]): Promise<unknown[]> {
  const out: unknown[] = [];
  const seen = new Set<string>();
  let token: string | undefined;
  do {
    const url = new URL(base);
    if (token) url.searchParams.set('pageToken', token);
    const page = await googleJson<T & { nextPageToken?: string }>(fetchImpl, url.href, accessToken);
    out.push(...items(page));
    token = page.nextPageToken;
    if (token && seen.has(token)) throw new Error('Google repeated a pagination token. Refresh the property list to try again.');
    if (token) seen.add(token);
  } while (token);
  return out;
}

export async function listGa4Properties(fetchImpl: FetchLike, accessToken: string, options: { includeHosts?: boolean } = {}): Promise<Ga4Property[]> {
  type PropertySummary = { property: string; displayName: string };
  type SummaryPage = { accountSummaries?: { propertySummaries?: PropertySummary[] }[] };
  const rows = await googlePages<SummaryPage>(fetchImpl, 'https://analyticsadmin.googleapis.com/v1beta/accountSummaries?pageSize=200', accessToken,
    page => (page.accountSummaries ?? []).flatMap(account => account.propertySummaries ?? [])) as PropertySummary[];
  const properties = [...new Map(rows.map(p => [p.property, p])).values()];
  const out: Ga4Property[] = properties.map(p => ({ id: p.property.replace(/^properties\//, ''), displayName: p.displayName, hosts: [] }));
  // Choosing a property needs the accessible list, not hundreds of separate stream lookups.
  if (options.includeHosts === false) return out;
  type Stream = { webStreamData?: { defaultUri?: string } };
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(4, out.length) }, async () => {
    while (next < out.length) {
      const property = out[next++];
      try {
        const streams = await googlePages<{ dataStreams?: Stream[] }>(fetchImpl,
          `https://analyticsadmin.googleapis.com/v1beta/properties/${encodeURIComponent(property.id)}/dataStreams?pageSize=200`, accessToken,
          page => page.dataStreams ?? []) as Stream[];
        property.hosts = [...new Set(streams.map(stream => hostOf(stream.webStreamData?.defaultUri)).filter((h): h is string => Boolean(h)))];
      } catch {
        // Access to a property does not guarantee access to its stream settings. Keep it selectable.
        property.hosts = [];
      }
    }
  }));
  return out;
}

export async function listGscSites(fetchImpl: FetchLike, accessToken: string): Promise<GscSite[]> {
  const data = await googleJson<{ siteEntry?: GscSite[] }>(fetchImpl, 'https://www.googleapis.com/webmasters/v3/sites', accessToken);
  return (data.siteEntry ?? []).filter((s) => s.permissionLevel !== 'siteUnverifiedUser');
}

export function matchGa4Property(domain: string, properties: Ga4Property[]): Ga4Property | undefined {
  const matches = properties.filter((p) => p.hosts.includes(domain));
  return matches.length === 1 ? matches[0] : undefined;
}

/** Prefers the domain property (covers all subdomains/protocols) over URL-prefix properties. */
export function matchGscSite(domain: string, sites: GscSite[]): GscSite | undefined {
  return (
    sites.find((s) => s.siteUrl === `sc-domain:${domain}`) ??
    sites.find((s) => s.siteUrl === `https://${domain}/`) ??
    sites.find((s) => s.siteUrl === `https://www.${domain}/`)
  );
}

export interface GoogleConnectSummary {
  accountEmail: string;
  googleAds?: { granted: boolean };
  analytics: { granted: boolean; connected: string[]; unmatched: string[] };
  searchConsole: { granted: boolean; connected: string[]; unmatched: string[] };
  adsense: { granted: boolean; connected: string[]; error?: string };
  admanager: { granted: boolean; connected: string[]; error?: string };
}

export type GoogleConnectResult = { ok: true; summary: GoogleConnectSummary } | { ok: false; error: string };

/**
 * Completes a Google sign-in: stores one refresh token for the Google account, then connects the
 * GA4 and Search Console integrations of every company whose production domain matches a property
 * or site that account can see. Unmatched companies keep their status with an explanatory note.
 */
export async function completeGoogleConnection(
  viewer: CompanyViewer,
  input: { code: string; redirectUri: string },
  fetchImpl: FetchLike = fetch
): Promise<GoogleConnectResult> {
  if (!isCompanyManager(viewer)) return { ok: false, error: 'Only managers can connect integrations.' };
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  if (!clientId || !clientSecret) return { ok: false, error: 'Google sign-in is not configured.' };

  const tokenRes = await fetchImpl('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code: input.code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: input.redirectUri,
      grant_type: 'authorization_code',
    }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!tokenRes.ok) return { ok: false, error: 'Google did not accept the sign-in. Please try again.' };
  const tokens = (await tokenRes.json()) as { access_token?: string; refresh_token?: string; scope?: string };
  if (!tokens.access_token || !tokens.refresh_token) {
    return { ok: false, error: 'Google did not grant offline access. Please try again and approve all requested access.' };
  }
  const granted = new Set((tokens.scope ?? '').split(' '));
  const analyticsGranted = granted.has('https://www.googleapis.com/auth/analytics.readonly');
  const searchGranted = granted.has('https://www.googleapis.com/auth/webmasters.readonly');
  const adsenseGranted = granted.has('https://www.googleapis.com/auth/adsense.readonly');
  const googleAdsGranted = granted.has('https://www.googleapis.com/auth/adwords');
  const admanagerGranted = granted.has('https://www.googleapis.com/auth/admanager');
  if (!analyticsGranted && !searchGranted && !adsenseGranted && !admanagerGranted && !googleAdsGranted) {
    return { ok: false, error: 'No supported Google integration access was granted.' };
  }

  const userinfo = await googleJson<{ email?: string }>(fetchImpl, 'https://openidconnect.googleapis.com/v1/userinfo', tokens.access_token).catch(
    () => ({ email: undefined })
  );
  const accountEmail = userinfo.email ?? 'Google account';

  let properties: Ga4Property[] = [];
  let sites: GscSite[] = [];
  try {
    if (analyticsGranted) properties = await listGa4Properties(fetchImpl, tokens.access_token);
    if (searchGranted) sites = await listGscSites(fetchImpl, tokens.access_token);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'unknown error';
    return { ok: false, error: `Signed in, but listing properties failed (${message}). Check that the Analytics Admin and Search Console APIs are enabled.` };
  }

  // One secret per Google account; re-signing in with the same account rotates it in place.
  const sealed = sealSecret('integration:google', tokens.refresh_token);
  const secret = await IntegrationSecret.findOneAndUpdate(
    { organizationId: viewer.organizationId, provider: 'google', hint: accountEmail },
    {
      $set: { sealed, rotatedAt: new Date() },
      $setOnInsert: { createdByUserId: new Types.ObjectId(viewer.userId) },
    },
    { upsert: true, new: true }
  ).select('_id');

  const companies = await listCompanyProfiles({ ...viewer, role: 'Administrator' });
  const summary: GoogleConnectSummary = {
    accountEmail,
    googleAds: { granted: googleAdsGranted },
    analytics: { granted: analyticsGranted, connected: [], unmatched: [] },
    searchConsole: { granted: searchGranted, connected: [], unmatched: [] },
    adsense: { granted: adsenseGranted, connected: [] },
    admanager: { granted: admanagerGranted, connected: [] },
  };

  for (const company of companies) {
    const companyObjectId = new Types.ObjectId(company.id);
    const targets: { provider: 'ga4' | 'gsc'; granted: boolean; bucket: GoogleConnectSummary['analytics'] }[] = [
      { provider: 'ga4', granted: analyticsGranted, bucket: summary.analytics },
      { provider: 'gsc', granted: searchGranted, bucket: summary.searchConsole },
    ];
    for (const target of targets) {
      if (!target.granted) continue;
      const connection = await IntegrationConnection.findOne({
        organizationId: viewer.organizationId,
        companyId: companyObjectId,
        provider: target.provider,
      })
        .select('_id status')
        .lean<{ _id: Types.ObjectId; status: string }>();
      if (!connection) continue;

      if (target.provider === 'ga4') {
        const pinned = await ExternalResource.find({ organizationId: viewer.organizationId, companyId: companyObjectId, provider: 'ga4', resourceType: 'property' }).select('externalId label').lean<{ externalId: string; label?: string }[]>();
        if (pinned.length) {
          if (pinned.every(p => properties.some(visible => visible.id === p.externalId))) {
            await IntegrationConnection.updateOne({ _id: connection._id }, { $set: { status: 'connected', secretId: secret._id, credentialHint: accountEmail, accountLabel: pinned.map(p=>p.label ?? p.externalId).join(' · '), planLimited: false, grantedScopes: [...granted].filter(s=>s.startsWith('https://')), connectedByUserId: new Types.ObjectId(viewer.userId), lastVerifiedAt: new Date() }, $unset: { lastError: '', planLabel: '' }, $inc: { revision: 1 } });
            target.bucket.connected.push(company.name);
          } else {
            target.bucket.unmatched.push(company.name);
            await IntegrationConnection.updateOne({ _id: connection._id }, { $set: { lastError: 'This Google account cannot see every selected Analytics property. Choose properties to update the selection; the previous connection was kept.' } });
          }
          continue;
        }
      }

      const match =
        company.domain && target.provider === 'ga4'
          ? (() => {
              const p = matchGa4Property(company.domain!, properties);
              return p ? { externalId: p.id, label: p.displayName, resourceType: 'property' } : undefined;
            })()
          : company.domain
            ? (() => {
                const s = matchGscSite(company.domain!, sites);
                return s ? { externalId: s.siteUrl, label: s.siteUrl, resourceType: 'site' } : undefined;
              })()
            : undefined;

      if (!match) {
        target.bucket.unmatched.push(company.name);
        if (connection.status !== 'connected') {
          const note = company.domain
            ? `${accountEmail}: Nucleas could not automatically match an ${target.provider === 'ga4' ? 'Analytics property' : 'accessible Search Console site'} to ${company.domain}. Use ${target.provider === 'ga4' ? 'Choose property' : 'Choose site'} to select it. This does not mean the account lacks access.`
            : 'Set a production domain so a property can be matched.';
          await IntegrationConnection.updateOne({ _id: connection._id }, { $set: { lastError: note } });
        }
        continue;
      }

      await IntegrationConnection.updateOne(
        { _id: connection._id },
        {
          $set: {
            status: 'connected',
            secretId: secret._id,
            credentialHint: accountEmail,
            accountLabel: match.label,
            planLimited: false,
            grantedScopes: [...granted].filter((s) => s.startsWith('https://')),
            connectedByUserId: new Types.ObjectId(viewer.userId),
            lastVerifiedAt: new Date(),
          },
          $unset: { lastError: '', planLabel: '' },
          $inc: { revision: 1 },
        }
      );
      await ExternalResource.updateOne(
        { organizationId: viewer.organizationId, provider: target.provider, resourceType: match.resourceType, externalId: match.externalId },
        {
          $set: {
            companyId: companyObjectId,
            label: match.label,
            canonicalType: 'Company',
            canonicalId: companyObjectId,
            lastSyncedAt: new Date(),
          },
        },
        { upsert: true }
      );
      target.bucket.connected.push(company.name);
      // Only a real change goes on the timeline, not every re-authorisation.
      if (connection.status !== 'connected') {
        const { recordActivity } = await import('@/lib/companies/activityLog');
        await recordActivity({ organizationId: viewer.organizationId, companyId: companyObjectId, kind: 'integration', title: `${target.provider === 'ga4' ? 'Google Analytics' : 'Search Console'} connected`, detail: match.label, actorUserId: viewer.userId });
      }
    }
  }

  // AdSense: only companies that actually monetise with AdSense (a site matching their domain) get it.
  if (adsenseGranted) {
    try {
      const adsenseSites = await listAdSenseSites(fetchImpl, tokens.access_token);
      for (const company of companies) {
        if (!company.domain) continue;
        const site = adsenseSites.find((x) => x.domain === company.domain);
        if (!site) continue;
        const companyObjectId = new Types.ObjectId(company.id);
        const existing = await IntegrationConnection.findOne({ organizationId: viewer.organizationId, companyId: companyObjectId, provider: 'adsense' })
          .select('status')
          .lean<{ status: string }>();
        if (existing?.status === 'disabled') continue; // removed on purpose
        await IntegrationConnection.updateOne(
          { organizationId: viewer.organizationId, companyId: companyObjectId, provider: 'adsense' },
          {
            $set: { status: 'connected', secretId: secret._id, credentialHint: accountEmail, accountLabel: site.domain, connectedByUserId: new Types.ObjectId(viewer.userId), lastVerifiedAt: new Date() },
            $setOnInsert: { scope: 'company', source: 'onboarding', grantedScopes: [], planLimited: false },
            $unset: { lastError: '' },
            $inc: { revision: 1 },
          },
          { upsert: true }
        );
        await ExternalResource.updateOne(
          { organizationId: viewer.organizationId, provider: 'adsense', resourceType: 'site', externalId: site.name },
          { $set: { companyId: companyObjectId, label: site.domain, canonicalType: 'Company', canonicalId: companyObjectId, lastSyncedAt: new Date() } },
          { upsert: true }
        );
        summary.adsense.connected.push(company.name);
        if (existing?.status !== 'connected') {
          const { recordActivity } = await import('@/lib/companies/activityLog');
          await recordActivity({ organizationId: viewer.organizationId, companyId: companyObjectId, kind: 'integration', title: 'Google AdSense connected', detail: site.domain, actorUserId: viewer.userId });
        }
      }
    } catch (err) {
      summary.adsense.error = err instanceof Error ? err.message : 'AdSense listing failed';
    }
  }

  // Ad Manager: a company is linked to the one network that serves its websites, with those websites ticked. Anything
  // unclear (no network, or several) is left for a manager to choose; an existing choice is never replaced.
  if (admanagerGranted) {
    try {
      const networks = await listAdManagerNetworks(fetchImpl, tokens.access_token);
      for (const company of companies) {
        const own = new Set(company.websites.map((w) => siteKey(w)));
        if (!own.size) continue;
        const serving = networks.filter((n) => n.sites.some((s) => own.has(siteKey(s))));
        const network = serving.length === 1 ? serving[0] : undefined;
        if (!network) continue;
        const companyObjectId = new Types.ObjectId(company.id);
        const existing = await IntegrationConnection.findOne({ organizationId: viewer.organizationId, companyId: companyObjectId, provider: 'admanager' })
          .select('status sites')
          .lean<{ status: string; sites?: string[] }>();
        if (existing?.status === 'disabled') continue; // removed on purpose
        const pinId = networkPinId(network.name, company.id);
        const pin = await ExternalResource.findOne({ organizationId: viewer.organizationId, companyId: companyObjectId, provider: 'admanager', resourceType: { $in: ['network', 'site'] } }).lean<{ externalId: string }>();
        if (pin && pin.externalId !== pinId) continue;
        const sites = company.websites.filter((w) => network.sites.some((s) => siteKey(s) === siteKey(w)));
        await IntegrationConnection.updateOne(
          { organizationId: viewer.organizationId, companyId: companyObjectId, provider: 'admanager' },
          {
            $set: {
              status: 'connected', secretId: secret._id, credentialHint: accountEmail, accountLabel: network.displayName, connectedByUserId: new Types.ObjectId(viewer.userId), lastVerifiedAt: new Date(),
              ...(existing?.sites?.length ? {} : { sites }),
            },
            $setOnInsert: { scope: 'company', source: 'onboarding', grantedScopes: [], planLimited: false },
            $unset: { lastError: '' },
            $inc: { revision: 1 },
          },
          { upsert: true }
        );
        await ExternalResource.updateOne(
          { organizationId: viewer.organizationId, provider: 'admanager', resourceType: 'network', externalId: pinId },
          { $set: { companyId: companyObjectId, label: network.displayName, canonicalType: 'Company', canonicalId: companyObjectId, lastSyncedAt: new Date() } },
          { upsert: true }
        );
        summary.admanager.connected.push(company.name);
        if (existing?.status !== 'connected') {
          const { recordActivity } = await import('@/lib/companies/activityLog');
          await recordActivity({ organizationId: viewer.organizationId, companyId: companyObjectId, kind: 'integration', title: 'Google Ad Manager connected', detail: `${network.displayName}: ${sites.join(', ')}`, actorUserId: viewer.userId });
        }
      }
    } catch (err) {
      summary.admanager.error = err instanceof Error ? err.message : 'AdManager listing failed';
    }
  }

  return { ok: true, summary };
}
