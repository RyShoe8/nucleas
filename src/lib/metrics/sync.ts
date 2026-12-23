import { gamChannel, observedGamDemand, needsGamProbe, type GamDemand } from './gamDemand';
import { randomUUID } from 'crypto';
import { Types } from 'mongoose';
import Client from '@/lib/models/Client';
import { IntegrationConnection } from '@/lib/models/Integration';
import { MetricSiteSnapshot, MetricSnapshot, MetricSyncState } from '@/lib/models/Metric';
import { siteKey } from '@/lib/companies/productionDomain';
import { invokeCapability } from '@/lib/capabilities/runtime';
import { defaultRange, isoDate } from '@/lib/capabilities/adapters/http';
import { getCapability, SEARCH_LAG_DAYS } from '@/lib/capabilities/registry';
import type { CompanyViewer } from '@/lib/companies/companyProfile';
import { METRICS, SUBSCRIPTIONS_PROVIDER, SYNC_CAPABILITIES, type MetricPoint } from './catalog';
import { subscriptionReportSchema } from './subscriptionContract';
import { clearSubscriptionData, readSubscriptionSource, storeSubscriptionReport, subscriptionSyncDays, SUBSCRIPTION_BACKFILL_DAYS, SUBSCRIPTION_RECONCILE_DAYS } from './subscriptions';
import { dailyEventCounts, EVENTS_PROVIDER } from '@/lib/integrations/companyEvents';
import { readServiceData, refreshServiceData, serviceCompanyIds } from '@/lib/companies/serviceData';
import type { FetchLike } from '@/lib/utils/fetchLike';

export const BACKFILL_DAYS = 90;
export const REFRESH_DAYS = 3;
const SYNC_INTERVAL_MS = 55 * 60 * 1000;
const LEASE_MS = 4 * 60 * 1000;

/** Every UTC date in a capability's fetch window — the same range the capability requests. */
export function windowDates(capabilityId: string, days: number, now: Date): string[] {
  const { startDate, endDate } = defaultRange(days, now, capabilityId === 'search.performance.read' ? SEARCH_LAG_DAYS : 1);
  const out: string[] = [];
  for (const d = new Date(`${startDate}T00:00:00Z`); isoDate(d) <= endDate; d.setUTCDate(d.getUTCDate() + 1)) out.push(isoDate(d));
  return out;
}

function systemViewer(organizationId: Types.ObjectId): CompanyViewer {
  return { userId: 'system', organizationId, employeeId: null, role: 'Administrator' };
}

/** The websites each company-scoped connection is assigned to (payments, email), by provider. */
async function assignedSites(organizationId: Types.ObjectId, companyId: Types.ObjectId): Promise<Map<string, string[]>> {
  const rows = await IntegrationConnection.find({ organizationId, companyId, status: 'connected', 'sites.0': { $exists: true } }).select('provider sites').lean<{ provider: string; sites?: string[] }[]>();
  return new Map(rows.map((row) => [row.provider, (row.sites ?? []).map((site) => siteKey(site)).filter(Boolean)]));
}

async function connectedProviders(organizationId: Types.ObjectId, companyId: Types.ObjectId): Promise<Set<string>> {
  const rows = await IntegrationConnection.find({
    organizationId,
    status: 'connected',
    planLimited: { $ne: true },
    $or: [{ companyId }, { companyId: null }],
  })
    .select('provider')
    .lean<{ provider: string }[]>();
  return new Set(rows.map((r) => r.provider));
}

export interface CompanySyncResult {
  written: number;
  /** One per source; `title` names it for people ("Ad revenue", "AdX revenue and performance"). */
  results: { capabilityId: string; title?: string; status: string; error?: string }[];
}

/**
 * Time one sync may spend starting sources. A source not started in time is deferred to the next sync instead of being
 * cut off with the request, which leaves it silently unsynced. Leaves room for the slowest source (an AdX report waits
 * up to ~35 s for Google) inside the 300 s route limit.
 */
export const SYNC_START_BUDGET_MS = 200_000;

/**
 * Subscription totals keep their own history and cadence: the source says which days it vouches for, so
 * nothing is ever filled in with zeros here. A failed read stores nothing and leaves earlier days as they are.
 */
async function syncSubscriptions(organizationId: Types.ObjectId, companyId: Types.ObjectId, now: Date, fetchImpl?: FetchLike): Promise<{ written: number; result: CompanySyncResult['results'][number] }> {
  const capabilityId = 'subscriptions.analytics.read';
  const title = getCapability(capabilityId)!.title;
  const read = async (days: number) => {
    const res = await invokeCapability(systemViewer(organizationId), String(companyId), capabilityId, { days }, { system: 'metrics-sync', fetchImpl, now });
    if (!res.ok) return { status: 'rejected', error: res.error };
    const { status, error, output, id } = res.invocation;
    return status === 'succeeded' && output != null ? { status, id, days, report: subscriptionReportSchema.parse(output) } : { status: status === 'succeeded' ? 'failed' : status, error };
  };
  const source = await readSubscriptionSource(companyId);
  let got = await read(subscriptionSyncDays(source, now));
  // A different business or currency behind the same connection must never be mixed into the old history.
  if (got.report && source && (got.report.source.id !== source.sourceId || got.report.currency !== source.currency)) {
    got = await read(SUBSCRIPTION_BACKFILL_DAYS);
    if (got.report) await clearSubscriptionData(companyId);
  }
  if (!got.report) return { written: 0, result: { capabilityId, title, status: got.status, error: got.error } };
  const written = await storeSubscriptionReport(organizationId, companyId, got.report, got.id, now, got.days >= SUBSCRIPTION_RECONCILE_DAYS);
  return { written, result: { capabilityId, title, status: 'succeeded' } };
}

/** Pulls each connected source for one company and upserts its daily metric values. */
export async function syncCompanyMetrics(
  organizationId: Types.ObjectId,
  companyId: Types.ObjectId,
  options: { days: number | ((capabilityId: string) => number); now?: Date; fetchImpl?: FetchLike; startBudgetMs?: number; clock?: () => number }
): Promise<CompanySyncResult> {
  const now = options.now ?? new Date();
  const clock = options.clock ?? Date.now;
  const started = clock();
  const budget = options.startBudgetMs ?? SYNC_START_BUDGET_MS;
  const today = isoDate(now);
  const providers = await connectedProviders(organizationId, companyId);
  const result: CompanySyncResult = { written: 0, results: [] };
  const daysFor = (id: string) => (typeof options.days === 'function' ? options.days(id) : options.days);
  // Reporting credentials always read website-scoped rows, even for single-site companies.
  // Keep only owned hosts; never substitute company totals for a website report.
  const company = await Client.findById(companyId).select('domain websites').lean<{ domain?: string; websites?: string[] }>();
  const ownSites = new Set([company?.domain, ...(company?.websites ?? [])].map((site) => siteKey(site)).filter(Boolean));
  const splitBySite = ownSites.size > 1;
  const assigned = splitBySite ? await assignedSites(organizationId, companyId) : new Map<string, string[]>();

  // First, so slower sources cannot use up the time.
  if (providers.has(SUBSCRIPTIONS_PROVIDER)) {
    const { written, result: outcome } = await syncSubscriptions(organizationId, companyId, now, options.fetchImpl);
    result.written += written;
    result.results.push(outcome);
  }

  for (const cap of SYNC_CAPABILITIES) {
    if (!providers.has(cap.provider)) continue;
    const title = getCapability(cap.capabilityId)?.title ?? cap.capabilityId;
    if (clock() - started > budget) {
      result.results.push({ capabilityId: cap.capabilityId, title, status: 'deferred', error: `${title} did not start: this sync ran out of time. It runs on the next sync.` });
      continue;
    }
    const days = daysFor(cap.capabilityId);
    const res = await invokeCapability(systemViewer(organizationId), String(companyId), cap.capabilityId, cap.windowed ? { days } : {}, {
      system: 'metrics-sync',
      fetchImpl: options.fetchImpl,
      now,
    });
    if (!res.ok) {
      result.results.push({ capabilityId: cap.capabilityId, title, status: 'rejected', error: res.error });
      continue;
    }
    const inv = res.invocation;
    const channel = gamChannel(cap.capabilityId);
    if (channel) {
      const connection = await IntegrationConnection.findOne({ organizationId, companyId, provider: 'admanager' }).select('gamDemand sites').lean();
      const previous = (connection?.gamDemand as GamDemand | undefined)?.[channel];
      const detection = inv.status === 'succeeded' && inv.output != null
        ? observedGamDemand(inv.output, now, previous)
        : { ...previous, status: 'unavailable', sites: connection?.sites ?? [], checkedAt: now.toISOString(), error: inv.error ?? 'Report not ready; no zero values inferred.' };
      await IntegrationConnection.updateOne({ organizationId, companyId, provider: 'admanager' }, { $set: { ['gamDemand.' + channel]: detection } });
    }
    result.results.push({ capabilityId: cap.capabilityId, title, status: inv.status, error: inv.error });
    if (inv.status !== 'succeeded' || inv.output == null) continue;

    const dates = cap.windowed ? windowDates(cap.capabilityId, days, now) : [];
    const ops = [];
    for (const metric of METRICS.filter((m) => m.capabilityId === cap.capabilityId)) {
      let points: MetricPoint[];
      try {
        points = metric.extract(inv.output, today);
      } catch {
        continue;
      }
      if (metric.kind === 'daily' && dates.length) {
        // Days without activity are written as 0 so a revised day never keeps a stale value.
        const byDate = new Map(points.map((p) => [p.date, p]));
        const currency = (inv.output as { currency?: string }).currency;
        points = dates.map((date) => byDate.get(date) ?? { date, value: 0, ...(metric.unit === 'money' && currency ? { breakdown: { [currency]: 0 } } : {}) });
      }
      for (const p of points) {
        ops.push({
          updateOne: {
            filter: { companyId, metricKey: metric.key, date: p.date },
            update: {
              $set: { organizationId, value: p.value, breakdown: p.breakdown ?? null, invocationId: new Types.ObjectId(inv.id) },
            },
            upsert: true,
          },
        });
      }
    }
    if (ops.length) {
      await MetricSnapshot.bulkWrite(ops, { ordered: false });
      result.written += ops.length;
    }
    if (splitBySite || (ownSites.size === 1 && ['analytics.traffic.read', 'search.performance.read'].includes(cap.capabilityId))) {
      const siteOps = [];
      const accountSites = (assigned.get(cap.provider) ?? []).filter((site) => ownSites.has(site));
      for (const metric of METRICS.filter((m) => m.capabilityId === cap.capabilityId && (m.extractSites || accountSites.length))) {
        let points: (MetricPoint & { site: string })[];
        try {
          // A source that splits by site says which; otherwise the account's assigned websites own its numbers.
          points = (metric.extractSites
            ? metric.extractSites(inv.output)
            : metric.extract(inv.output, today).flatMap((p) => accountSites.map((site) => ({ ...p, site }))))
            .filter((p) => ownSites.has(siteKey(p.site)));
        } catch {
          continue;
        }
        // Only the websites this source actually reports: a site it does not cover has no data, not zeros.
        const reportedSites = cap.provider === 'admanager' && Array.isArray((inv.output as { domains?: unknown }).domains)
          ? (inv.output as { domains: string[] }).domains.filter(s => ownSites.has(siteKey(s))) : [];
        for (const site of new Set([...points.map((p) => siteKey(p.site)), ...reportedSites.map(siteKey)])) {
          const mine = new Map(points.filter((p) => siteKey(p.site) === site).map((p) => [p.date, p]));
          // Like the totals: a day with no activity is 0, so a revised day never keeps a stale value.
          const daysToWrite = metric.kind === 'daily' && dates.length ? dates : [...mine.keys()];
          for (const date of daysToWrite) {
            const currency = (inv.output as { currency?: string }).currency;
            const p: { value: number; breakdown?: Record<string, number> } = mine.get(date) ?? { value: 0, ...(metric.unit === 'money' && currency ? { breakdown: { [currency]: 0 } } : {}) };
            siteOps.push({
              updateOne: {
                filter: { companyId, site, metricKey: metric.key, date },
                update: { $set: { organizationId, value: p.value, breakdown: p.breakdown ?? null, invocationId: new Types.ObjectId(inv.id) } },
                upsert: true,
              },
            });
          }
        }
      }
      if (siteOps.length) await MetricSiteSnapshot.bulkWrite(siteOps, { ordered: false });
    }
  }
  if (providers.has(EVENTS_PROVIDER)) {
    // First-party signup events are already in Nucleas; aggregate them into daily counts.
    const days = daysFor('internal.events.signups');
    const counts = await dailyEventCounts(companyId, 'user.signed_up', windowDates('internal.events.signups', days, now));
    await MetricSnapshot.bulkWrite(
      counts.map((p) => ({
        updateOne: { filter: { companyId, metricKey: 'users_new', date: p.date }, update: { $set: { organizationId, value: p.value } }, upsert: true },
      })),
      { ordered: false }
    );
    result.written += counts.length;
    result.results.push({ capabilityId: 'internal.events.signups', status: 'succeeded' });
  }
  return result;
}

/**
 * Syncs one company under a lease. Each source backfills its history on its first successful run;
 * later runs refresh the last few days (providers revise them). `force` ignores the hourly interval
 * (manual "Sync now") but never an active lease.
 */
export async function runCompanySync(
  company: { _id: Types.ObjectId; organizationId: Types.ObjectId },
  options: { now?: Date; force?: boolean; recheckGam?: boolean; fetchImpl?: FetchLike } = {}
): Promise<{ status: 'synced' | 'busy' | 'not_due'; result?: CompanySyncResult }> {
  const now = options.now ?? new Date();
  const token = randomUUID();
  await MetricSyncState.updateOne({ companyId: company._id }, { $setOnInsert: { organizationId: company.organizationId } }, { upsert: true });

  const leaseFree = { $or: [{ leaseUntil: { $exists: false } }, { leaseUntil: null }, { leaseUntil: { $lt: now } }] };
  const due = { $or: [{ lastRunAt: { $exists: false } }, { lastRunAt: null }, { lastRunAt: { $lt: new Date(now.getTime() - SYNC_INTERVAL_MS) } }] };
  const claimed = await MetricSyncState.findOneAndUpdate(
    { companyId: company._id, $and: options.force ? [leaseFree] : [leaseFree, due] },
    { $set: { leaseUntil: new Date(now.getTime() + LEASE_MS), leaseToken: token } },
    { new: true }
  ).lean();
  if (!claimed) {
    const state = await MetricSyncState.findOne({ companyId: company._id }).select('leaseUntil').lean<{ leaseUntil?: Date }>();
    return { status: state?.leaseUntil && state.leaseUntil > now ? 'busy' : 'not_due' };
  }

  try {
    const done = new Set(claimed.backfilledCapabilities ?? []);
    const siteDone = new Set(claimed.backfilledSiteCapabilities ?? []);
    // Existing single-site companies already have totals but no website rows. Fetch
    // their full Google history once, rather than only the usual three recent days.
    const siteCapabilities = new Set(['analytics.traffic.read', 'search.performance.read']);
    const gam = await IntegrationConnection.findOne({ organizationId: company.organizationId, companyId: company._id, provider: 'admanager', status: 'connected' }).select('gamDemand sites').lean();
    const gamSites = gam?.sites?.length ? gam.sites : gam ? [(await Client.findById(company._id).select('domain').lean())?.domain ?? ''].filter(Boolean) : [];
    for (const [channel, capability] of [['adx', 'ads.adx.revenue.read'], ['adsense', 'ads.gam.adsense.revenue.read']] as const) {
      if (gam && needsGamProbe((gam.gamDemand as GamDemand | undefined)?.[channel], gamSites, options.recheckGam)) done.delete(capability);
    }
    const result = await syncCompanyMetrics(company.organizationId, company._id, {
      days: (id) => (done.has(id) && (!siteCapabilities.has(id) || siteDone.has(id)) ? REFRESH_DAYS : BACKFILL_DAYS),
      now,
      fetchImpl: options.fetchImpl,
    });
    if (await readServiceData(company.organizationId, String(company._id))) {
      try {
        await refreshServiceData(company.organizationId, String(company._id));
        result.results.push({ capabilityId: 'service.metrics.read', status: 'succeeded' });
      } catch {
        result.results.push({ capabilityId: 'service.metrics.read', status: 'failed', error: 'Service data could not refresh. Check the saved admin session; previous data is retained.' });
      }
    }
    const ok = result.results.every((r) => r.status === 'succeeded');
    const newlyBackfilled = result.results.filter((r) => r.status === 'succeeded' && !done.has(r.capabilityId)).map((r) => r.capabilityId);
    const newlySiteBackfilled = result.results.filter((r) => r.status === 'succeeded' && siteCapabilities.has(r.capabilityId) && !siteDone.has(r.capabilityId)).map((r) => r.capabilityId);
    await MetricSyncState.updateOne(
      { companyId: company._id, leaseToken: token },
      {
        $set: {
          lastRunAt: now,
          ...(ok ? { lastSuccessAt: now } : {}),
          lastSummary: result.results.map((r) => `${r.capabilityId}:${r.status}`).join(' ').slice(0, 500),
        },
        $unset: { leaseUntil: '', leaseToken: '' },
        ...((newlyBackfilled.length || newlySiteBackfilled.length) ? { $addToSet: { ...(newlyBackfilled.length ? { backfilledCapabilities: { $each: newlyBackfilled } } : {}), ...(newlySiteBackfilled.length ? { backfilledSiteCapabilities: { $each: newlySiteBackfilled } } : {}) } } : {}),
      }
    );
    return { status: 'synced', result };
  } catch (err) {
    await MetricSyncState.updateOne({ companyId: company._id, leaseToken: token }, { $set: { lastRunAt: now }, $unset: { leaseUntil: '', leaseToken: '' } });
    throw err;
  }
}

/** Cron entry: syncs due companies (last run over ~an hour ago) within a time budget. */
export async function processMetricSync(options: { now?: Date; budgetMs?: number; maxCompanies?: number; fetchImpl?: FetchLike } = {}) {
  const started = Date.now();
  const budgetMs = options.budgetMs ?? 240_000;
  const maxCompanies = options.maxCompanies ?? 10;
  const summary = { synced: 0, skipped: 0, failed: 0 };

  const companyIds = (await IntegrationConnection.distinct('companyId', { status: 'connected', companyId: { $ne: null } })) as Types.ObjectId[];
  companyIds.push(...await serviceCompanyIds());
  const companies = await Client.find({ _id: { $in: companyIds }, archivedAt: { $exists: false } })
    .select('organizationId')
    .lean<{ _id: Types.ObjectId; organizationId: Types.ObjectId }[]>();

  for (const company of companies) {
    if (summary.synced + summary.failed >= maxCompanies || Date.now() - started > budgetMs) break;
    try {
      const res = await runCompanySync(company, { now: options.now, fetchImpl: options.fetchImpl });
      if (res.status === 'synced') summary.synced += 1;
      else summary.skipped += 1;
    } catch (err) {
      console.error('[metrics-sync] company failed', String(company._id), err instanceof Error ? err.message : 'unknown');
      summary.failed += 1;
    }
  }
  return summary;
}
