import { createHash, randomUUID } from 'crypto';
import { ExternalResource } from '@/lib/models/Integration';
import { PrebidDaily } from '@/lib/models/PrebidDaily';
import { CapabilityError, type CapabilityRunContext } from '../types';
import { providerJson } from './http';
import { googleAccessToken } from './google';
import { normalizeDomain } from './adsense';

const BASE = 'https://admanager.googleapis.com/v1';
type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;
interface Network { name: string; displayName?: string; currencyCode?: string; timeZone?: string }
interface Site { name: string; url: string }
export interface AdManagerSite { name: string; domain: string; network: string }
export interface AdManagerNetwork { name: string; displayName: string; code: string; sites: string[] }

/** A network chosen for one company is stored as "<network>@<companyId>", because several companies may share it. */
export function networkPinId(network: string, companyId: string): string {
  return `${network}@${companyId}`;
}
type Value = { intValue?: string; doubleValue?: number; stringValue?: string };
export interface AdxRow { dimensionValues?: Value[]; metricValueGroups?: { primaryValues?: Value[] }[] }
export interface AdxOutput {
  site: string; domain: string; startDate: string; endDate: string; currency: string; timeZone: string;
  totalEarnings: number; impressions: number; clicks: number;
  days: { date: string; earnings: number; impressions: number; clicks: number }[];
  /** Every company website the report covered (the pinned site's domain first). */
  domains?: string[];
  /** The same numbers per website; www. is merged into the bare domain. */
  siteDays?: { date: string; site: string; earnings: number; impressions: number; clicks: number }[];
}

/** At most this many websites go into one report filter (each also as www.). */
const MAX_REPORT_DOMAINS = 20;

async function listAll<T>(fetchImpl: FetchLike, token: string, path: string, key: string): Promise<T[]> {
  const out: T[] = [];
  let pageToken = '';
  const seen = new Set<string>();
  do {
    const query = new URLSearchParams({ pageSize: '1000', ...(pageToken ? { pageToken } : {}) });
    const res = await fetchImpl(`${BASE}/${path}?${query}`, {
      headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(15_000), redirect: 'error',
    });
    if (!res.ok) throw new Error(`Ad Manager returned ${res.status}. Enable the Ad Manager API and network API access, then reconnect Google with reporting permissions.`);
    const data = await res.json() as Record<string, unknown>;
    out.push(...((data[key] ?? []) as T[]));
    pageToken = typeof data.nextPageToken === 'string' ? data.nextPageToken : '';
    if (pageToken && seen.has(pageToken)) throw new Error('Ad Manager pagination did not advance.');
    seen.add(pageToken);
    if (seen.size > 100) throw new Error('Ad Manager listing exceeds the supported page limit.');
  } while (pageToken);
  return out;
}

/** Every Ad Manager network the token can see, with the websites set up in each. */
export async function listAdManagerNetworks(fetchImpl: FetchLike, token: string): Promise<AdManagerNetwork[]> {
  const networks = await listAll<Network & { networkCode?: string }>(fetchImpl, token, 'networks', 'networks');
  const out: AdManagerNetwork[] = [];
  for (const network of networks) {
    if (!/^networks\/\d+$/.test(network.name)) throw new Error('Ad Manager returned an invalid network.');
    const sites = await listAll<Site>(fetchImpl, token, `${network.name}/sites`, 'sites');
    const code = network.networkCode ?? network.name.split('/')[1];
    out.push({
      name: network.name,
      displayName: network.displayName || `Network ${code}`,
      code,
      sites: [...new Set(sites.filter((s) => s.url).map((s) => normalizeDomain(s.url)))].sort(),
    });
  }
  return out;
}

export async function listAdManagerSites(fetchImpl: FetchLike, token: string): Promise<AdManagerSite[]> {
  const networks = await listAll<Network>(fetchImpl, token, 'networks', 'networks');
  const out: AdManagerSite[] = [];
  for (const network of networks) {
    if (!/^networks\/\d+$/.test(network.name)) throw new Error('Ad Manager returned an invalid network.');
    const sites = await listAll<Site>(fetchImpl, token, `${network.name}/sites`, 'sites');
    for (const site of sites) {
      if (site.name.startsWith(network.name + '/sites/') && site.url) {
        out.push({ name: site.name, domain: normalizeDomain(site.url), network: network.displayName ? `${network.displayName} (${network.name})` : network.name });
      }
    }
  }
  return out;
}

function dateParts(date: string) {
  const [year, month, day] = date.split('-').map(Number);
  return { year, month, day };
}

export function adxReportDefinition(domain: string | string[], range: { startDate: string; endDate: string }, currency: string, channel: 'adx' | 'adsense' = 'adx') {
  const domains = (Array.isArray(domain) ? domain : [domain]).slice(0, MAX_REPORT_DOMAINS);
  return {
    reportType: 'HISTORICAL', dimensions: ['DATE', 'SITE'],
    metrics: channel === 'adsense' ? ['ADSENSE_REVENUE', 'ADSENSE_IMPRESSIONS', 'ADSENSE_CLICKS'] : ['AD_EXCHANGE_REVENUE', 'AD_EXCHANGE_IMPRESSIONS', 'AD_EXCHANGE_CLICKS'],
    dateRange: { fixed: { startDate: dateParts(range.startDate), endDate: dateParts(range.endDate) } },
    currencyCode: currency.toUpperCase(), timeZoneSource: 'PUBLISHER',
    filters: [{ fieldFilter: { field: { dimension: 'SITE' }, operation: 'IN', values: domains.flatMap((d) => [{ stringValue: d }, { stringValue: `www.${d}` }]) } }],
  };
}

/** AdSense can be attributed to inventory even when SITE is not populated. */
export function adsenseInventoryDefinition(range: { startDate: string; endDate: string }, currency: string) {
  const { filters: _filters, ...definition } = adxReportDefinition([], range, currency, 'adsense');
  return { ...definition, dimensions: ['DATE', 'AD_UNIT_NAME_TOP_LEVEL'] };
}

/** Only unique, exact normalized inventory names are trusted. Never assign a whole network to one site. */
export function adsenseInventoryRows(rows: AdxRow[], domains: string[]): AdxRow[] {
  const normalize = (name: string) => name.toLowerCase().replace(/[^a-z0-9]/g, '');
  const out: AdxRow[] = [];
  let activeUnmapped = false;
  for (const row of rows) {
    const name = normalize(row.dimensionValues?.[1]?.stringValue ?? '');
    const matches = domains.filter(domain => name && [domain, `www.${domain}`, domain.replace(/\.[^.]+$/, '')].some(alias => normalize(alias) === name));
    if (matches.length > 1) throw new CapabilityError('needs_setup', 'AdSense inventory matches more than one selected website. Use distinct top-level ad unit names matching the website domains.');
    if (matches.length === 1) {
      out.push({ ...row, dimensionValues: [row.dimensionValues![0], { stringValue: matches[0] }] });
    } else if (row.metricValueGroups?.some(group => group.primaryValues?.some(value => Number(value.intValue ?? value.doubleValue ?? 0) !== 0))) activeUnmapped = true;
  }
  if (!out.length && activeUnmapped) throw new CapabilityError('needs_setup', 'GAM reports AdSense activity, but its top-level ad unit names could not be matched to the selected websites. Use top-level names matching each website domain or business name; network revenue has not been assigned to this company.');
  return out;
}

/** Which field Google filled, never the amount: enough to diagnose a format problem without logging revenue. */
function unsupported(metric: string, value: Value | undefined): CapabilityError {
  const fields = Object.keys(value ?? {}).join(', ') || 'no value';
  return new CapabilityError('failed', `Ad Manager returned an unsupported value for ${metric} (${fields}).`);
}

function parseInteger(value: Value | undefined, metric: string): number {
  const n = value?.intValue !== undefined && /^-?\d+$/.test(value.intValue) ? Number(value.intValue)
    : typeof value?.doubleValue === 'number' && Number.isInteger(value.doubleValue) ? value.doubleValue : null;
  if (n === null) throw unsupported(metric, value);
  if (!Number.isSafeInteger(n)) throw new CapabilityError('failed', `Ad Manager returned an out-of-range number for ${metric}.`);
  return n;
}

/**
 * A MONEY value as micros. Google does not document the unit of MONEY in report rows, so the two cases are read by
 * what they can be: an integer is micros, and a decimal is currency units. implausibleCpm catches a wrong reading.
 */
function moneyMicros(value: Value | undefined, metric: string): number {
  if (typeof value?.doubleValue === 'number' && Number.isFinite(value.doubleValue)) return Math.round(value.doubleValue * 1_000_000);
  return parseInteger(value, metric);
}

/** Enough impressions for a CPM to mean something, and bounds no real AdX day falls outside. */
const CPM_MIN_IMPRESSIONS = 100;
const CPM_RANGE = { min: 0.001, max: 2000 };

/** Micros per impression, as a CPM in currency units, far outside any real range: the money unit was read wrongly. */
export function implausibleCpm(micros: number, impressions: number): boolean {
  if (micros <= 0 || impressions < CPM_MIN_IMPRESSIONS) return false;
  const cpm = (micros / 1_000_000 / impressions) * 1000;
  return cpm < CPM_RANGE.min || cpm > CPM_RANGE.max;
}

type AdxEntry = { date: string; site: string; micros: number; impressions: number; clicks: number };

/** Report rows as one entry per day and website, checked against the requested sites and dates. */
function readAdxRows(rows: AdxRow[], domain: string | string[], range: { startDate: string; endDate: string }): AdxEntry[] {
  const allowed = new Set(Array.isArray(domain) ? domain : [domain]);
  const entries = new Map<string, AdxEntry>();
  for (const row of rows) {
    const raw = row.dimensionValues?.[0]?.stringValue ?? row.dimensionValues?.[0]?.intValue ?? '';
    const date = /^\d{8}$/.test(raw) ? `${raw.slice(0, 4)}-${raw.slice(4, 6)}-${raw.slice(6, 8)}` : raw;
    const site = normalizeDomain(row.dimensionValues?.[1]?.stringValue ?? '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date < range.startDate || date > range.endDate || !allowed.has(site)) {
      throw new CapabilityError('failed', "Ad Manager returned data outside the company's websites or the requested date range.");
    }
    if (row.metricValueGroups?.length !== 1) throw new CapabilityError('failed', 'Unexpected Ad Manager comparison columns.');
    const values = row.metricValueGroups[0].primaryValues;
    if (values?.length !== 3) throw new CapabilityError('failed', 'Ad Manager returned incomplete AdX metrics.');
    const key = `${date}|${site}`;
    const entry = entries.get(key) ?? { date, site, micros: 0, impressions: 0, clicks: 0 };
    entry.micros += moneyMicros(values[0], 'AD_EXCHANGE_REVENUE');
    entry.impressions += parseInteger(values[1], 'AD_EXCHANGE_IMPRESSIONS');
    entry.clicks += parseInteger(values[2], 'AD_EXCHANGE_CLICKS');
    entries.set(key, entry);
  }
  return [...entries.values()];
}

/** The same report per website, money in hundredths. */
export function parseAdxSiteRows(rows: AdxRow[], domain: string | string[], range: { startDate: string; endDate: string }): NonNullable<AdxOutput['siteDays']> {
  return readAdxRows(rows, domain, range)
    .sort((a, b) => a.date.localeCompare(b.date) || a.site.localeCompare(b.site))
    .map((e) => ({ date: e.date, site: e.site, earnings: Math.round(e.micros / 10_000), impressions: e.impressions, clicks: e.clicks }));
}

export function parseAdxRows(rows: AdxRow[], domain: string | string[], range: { startDate: string; endDate: string }): AdxOutput['days'] {
  const days = new Map<string, { date: string; micros: number; impressions: number; clicks: number }>();
  for (const entry of readAdxRows(rows, domain, range)) {
    const day = days.get(entry.date) ?? { date: entry.date, micros: 0, impressions: 0, clicks: 0 };
    day.micros += entry.micros;
    day.impressions += entry.impressions;
    day.clicks += entry.clicks;
    days.set(entry.date, day);
  }
  // A wrong unit is off by orders of magnitude: refuse it rather than record revenue nobody can trust.
  for (const day of days.values()) {
    if (implausibleCpm(day.micros, day.impressions)) throw new CapabilityError('failed', `Ad Manager revenue for ${day.date} does not fit its impressions, so it was not recorded. Its money format may have changed.`);
  }
  // Nucleas money points use hundredths.
  return [...days.values()].sort((a, b) => a.date.localeCompare(b.date)).map(d => ({
    date: d.date, earnings: Math.round(d.micros / 10_000), impressions: d.impressions, clicks: d.clicks,
  }));
}

type Operation = { name?: string; done?: boolean; error?: { code?: number }; response?: { reportResult?: string } };
type ReportState = { report?: string; operation?: string; completedAt?: string; leaseUntil?: Date; leaseToken?: string };
type ReportRequest = <T>(path: string, method?: string, body?: unknown) => Promise<T>;

export class ReportSizeError extends CapabilityError {
  constructor() { super('failed', 'Ad Manager report is too large for one date window.'); }
}

/** Split only oversized reports; authentication, malformed pagination and other failures stay failures. */
export async function readReportWindows<T>(range: { startDate: string; endDate: string }, read: (range: { startDate: string; endDate: string }) => Promise<T[]>): Promise<T[]> {
  try { return await read(range); }
  catch (error) {
    if (!(error instanceof ReportSizeError)) throw error;
    const start = Date.parse(`${range.startDate}T00:00:00Z`);
    const end = Date.parse(`${range.endDate}T00:00:00Z`);
    const days = Math.round((end - start) / 86_400_000) + 1;
    if (days <= 1) throw new CapabilityError('failed', `Ad Manager report for ${range.startDate} exceeds the safe single-day size. No partial revenue totals were returned.`);
    const windows = chunkRange(range, Math.ceil(days / 2));
    const rows: T[] = [];
    for (const window of windows) for (const row of await readReportWindows(window, read)) rows.push(row);
    return rows;
  }
}

/** The chosen network, the company websites it reports on, its currency and timezone, and an authorised request. */
interface NetworkScope { network: string; site: string; domain: string; domains: string[]; currency: string; timeZone: string; request: ReportRequest }

async function networkScope(ctx: CapabilityRunContext): Promise<NetworkScope> {
  const pinned = ctx.access.resource?.externalId ?? '';
  // A chosen network ("networks/123@company"), or a single site chosen before networks could be ("networks/123/sites/4").
  const network = /^(networks\/\d+)(?:@[a-f0-9]{24}|\/sites\/\d+)$/.exec(pinned)?.[1];
  if (!network) throw new CapabilityError('needs_setup', 'Choose the Ad Manager network for this company.');
  const legacySite = /\/sites\/\d+$/.test(pinned) ? pinned : null;
  const legacyDomain = legacySite ? normalizeDomain(ctx.access.resource?.label ?? '') : '';
  // The websites ticked for this connection decide what the report covers; an older single-site choice is its own site.
  const domains = [...new Set((ctx.access.sites?.length ? ctx.access.sites : legacyDomain ? [legacyDomain] : []).map((w) => normalizeDomain(w)))]
    .filter((d) => /^[a-z0-9.-]+\.[a-z]{2,}$/.test(d))
    .slice(0, MAX_REPORT_DOMAINS);
  if (!domains.length) throw new CapabilityError('needs_setup', "Choose which of the company's websites this Ad Manager network serves.");
  const token = await googleAccessToken(ctx);
  const request: ReportRequest = <T>(path: string, method = 'GET', body?: unknown) => providerJson<T>(ctx, `${BASE}/${path}`, {
    method, headers: { authorization: `Bearer ${token}` }, ...(body ? { body: JSON.stringify(body) } : {}),
  }, 'Ad Manager');
  if (legacySite && !ctx.access.sites?.length) {
    const actualSite = await request<Site>(legacySite);
    if (normalizeDomain(actualSite.url) !== legacyDomain) throw new CapabilityError('needs_setup', 'The chosen Ad Manager site changed. Choose the network again.');
  }
  const info = await request<Network>(network);
  if (!info.currencyCode || !info.timeZone) throw new CapabilityError('failed', 'Ad Manager did not return its reporting currency and timezone.');
  return { network, site: legacySite ?? network, domain: domains[0], domains, currency: info.currencyCode, timeZone: info.timeZone, request };
}

/**
 * Runs one saved report and returns its rows. The report and its operation are persisted (under a lease) so a slow
 * Google report resumes on the next sync instead of starting again.
 */
async function runReport(ctx: CapabilityRunContext, scope: NetworkScope, job: {
  resourceType: string; key: unknown; displayName: string; label: string; definition: unknown;
}): Promise<AdxRow[]> {
  const { network, request } = scope;
  const key = createHash('sha256').update(JSON.stringify(job.key)).digest('hex');
  const filter = { organizationId: ctx.organizationId, companyId: ctx.companyId, provider: 'admanager', resourceType: job.resourceType, externalId: key };
  await ExternalResource.updateOne(filter, { $setOnInsert: { canonicalType: 'Company', canonicalId: ctx.companyId, metadata: {} } }, { upsert: true });
  const leaseToken = randomUUID();
  const claimed = await ExternalResource.findOneAndUpdate({
    ...filter, $or: [{ 'metadata.leaseUntil': { $exists: false } }, { 'metadata.leaseUntil': { $lt: new Date() } }],
  }, { $set: { 'metadata.leaseUntil': new Date(Date.now() + 180_000), 'metadata.leaseToken': leaseToken } }, { new: true }).lean();
  if (!claimed) throw new CapabilityError('uncertain', `${job.label} reporting is already running. Try syncing again shortly.`);
  const state = (claimed.metadata ?? {}) as ReportState;
  const save = async (changes: Partial<ReportState>) => {
    Object.assign(state, changes);
    await ExternalResource.updateOne({ ...filter, 'metadata.leaseToken': leaseToken }, { $set: Object.fromEntries(Object.entries(changes).map(([k, v]) => [`metadata.${k}`, v])) });
  };
  try {
    if (!state.report) {
      const report = await request<{ name: string }>(`${network}/reports`, 'POST', { displayName: job.displayName, visibility: 'HIDDEN', reportDefinition: job.definition });
      if (!new RegExp(`^${network}/reports/\\d+$`).test(report.name)) throw new CapabilityError('failed', 'Invalid Ad Manager report name.');
      await save({ report: report.name });
    }
    if (!state.operation || (state.completedAt && Date.now() - Date.parse(state.completedAt) > 600_000)) {
      const op = await request<Operation>(`${state.report}:run`, 'POST', {});
      if (!op.name) throw new CapabilityError('failed', 'Ad Manager did not return a report operation.');
      await save({ operation: op.name, completedAt: '' });
    }
    if (!state.operation?.startsWith(`${network}/operations/`) || !/^[a-zA-Z0-9_/-]+$/.test(state.operation)) throw new CapabilityError('failed', 'Invalid Ad Manager operation.');
    let op = await request<Operation>(state.operation);
    for (const delay of [5000, 10000, 20000]) {
      if (op.done) break;
      await new Promise(resolve => setTimeout(resolve, delay));
      op = await request<Operation>(state.operation);
    }
    if (!op.done) throw new CapabilityError('uncertain', `Google is still preparing the ${job.label} report. The next sync will resume it.`);
    if (op.error) {
      await save({ operation: '', completedAt: '' });
      throw new CapabilityError('failed', `Ad Manager report failed (code ${op.error.code ?? 'unknown'}). Check reporting permissions and site/metric compatibility.`);
    }
    const result = op.response?.reportResult;
    if (!result?.startsWith(`${state.report}/results/`) || !/^[a-zA-Z0-9_/-]+$/.test(result)) throw new CapabilityError('failed', 'Ad Manager returned an invalid report result.');
    const rows: AdxRow[] = [];
    let pageToken = '';
    const seen = new Set<string>();
    do {
      const query = new URLSearchParams({ pageSize: '10000', ...(pageToken ? { pageToken } : {}) });
      const page = await request<{ rows?: AdxRow[]; nextPageToken?: string; totalRowCount?: number }>(`${result}:fetchRows?${query}`);
      if ((page.totalRowCount ?? 0) > 100_000) throw new ReportSizeError();
      rows.push(...(page.rows ?? []));
      pageToken = page.nextPageToken ?? '';
      if (pageToken && seen.has(pageToken)) throw new CapabilityError('failed', 'Ad Manager report pagination did not advance. No partial revenue totals were returned.');
      if ((pageToken && seen.size >= 99) || rows.length > 100_000) throw new ReportSizeError();
      seen.add(pageToken);
    } while (pageToken);
    if (!state.completedAt) await save({ completedAt: new Date().toISOString() });
    return rows;
  } finally {
    await ExternalResource.updateOne({ ...filter, 'metadata.leaseToken': leaseToken }, { $unset: { 'metadata.leaseUntil': '', 'metadata.leaseToken': '' } });
  }
}

export const admanagerRevenue = (ctx: CapabilityRunContext, range: { startDate: string; endDate: string }) => admanagerChannelRevenue(ctx, range, 'adx');
export const admanagerAdsenseRevenue = (ctx: CapabilityRunContext, range: { startDate: string; endDate: string }) => admanagerChannelRevenue(ctx, range, 'adsense');

async function admanagerChannelRevenue(ctx: CapabilityRunContext, range: { startDate: string; endDate: string }, channel: 'adx' | 'adsense'): Promise<AdxOutput> {
  const scope = await networkScope(ctx);
  const { site, domain, domains } = scope;
  let rows = await runReport(ctx, scope, {
    resourceType: channel === 'adx' ? 'adx_report' : 'gam_adsense_report', label: channel === 'adx' ? 'AdX' : 'AdSense', key: [site, domains, range, ctx.access.connectionId],
    displayName: `Nucleas ${channel === 'adx' ? 'AdX' : 'AdSense'} · ${domains.length > 1 ? `${domain} +${domains.length - 1}` : domain} · ${range.startDate}–${range.endDate}`,
    definition: adxReportDefinition(domains, range, scope.currency, channel),
  });
  if (channel === 'adsense' && !parseAdxRows(rows, domains, range).some(day => day.earnings !== 0 || day.impressions > 0 || day.clicks > 0)) {
    const inventory = await readReportWindows(range, window => runReport(ctx, scope, {
      resourceType: 'gam_adsense_inventory_report', label: 'AdSense inventory',
      key: [site, domains, window, ctx.access.connectionId, 'inventory-v1'],
      displayName: `Nucleas AdSense inventory · ${window.startDate}–${window.endDate}`,
      definition: adsenseInventoryDefinition(window, scope.currency),
    }));
    rows = adsenseInventoryRows(inventory, domains);
  }
  const first = rows[0]?.metricValueGroups?.[0]?.primaryValues?.[0];
  if (first) console.info(`[admanager] ${domain}: ${rows.length} report rows, revenue sent as ${Object.keys(first).join(', ') || 'no value'}`);
  const days = parseAdxRows(rows, domains, range);
  const siteDays = parseAdxSiteRows(rows, domains, range);
  return { site, domain, domains, siteDays, ...range, currency: scope.currency.toLowerCase(), timeZone: scope.timeZone, days,
    totalEarnings: days.reduce((n, d) => n + d.earnings, 0), impressions: days.reduce((n, d) => n + d.impressions, 0), clicks: days.reduce((n, d) => n + d.clicks, 0) };
}

// ---------------------------------------------------------------------------------------------------------------
// Header bidding (Prebid and Amazon) revenue, per exchange and price point.
//
// Prebid line items are global: one per price point, in orders such as "TAS Prebid - All (High) - 0.01 to 4.50",
// with the line item rate set to that price. The exchange that won is passed on the request as the key-value
// `hb_bidder`, reported as a custom dimension. Amazon (UAM/TAM) has its own orders. Revenue is impressions × rate,
// an estimate: the price point is the bid rounded down to its bucket.
// ---------------------------------------------------------------------------------------------------------------

/** The key-value that names the winning Prebid exchange. */
export const PREBID_BIDDER_KEY = 'hb_bidder';
/** Order names that hold header bidding line items; the rest of each row is classified in headerBiddingSource. */
const HEADER_BIDDING_ORDER_HINTS = ['Prebid', 'prebid', 'PREBID', 'A9', 'UAM', 'TAM'];
/** Start with 30 days; dense reports automatically split into smaller date windows. */
export const PREBID_CHUNK_DAYS = 30;

export interface PrebidRow {
  date: string; site: string; exchange: string; format: 'display' | 'native';
  /** Line item rate (the price point) in micros per 1,000 impressions. */
  cpmMicros: number;
  impressions: number;
  /** Estimated revenue in micros. */
  revenueMicros: number;
}
export interface PrebidOutput {
  site: string; domain: string; domains: string[]; startDate: string; endDate: string; currency: string; timeZone: string;
  /** Whether the exchange key-value could be reported; without it every Prebid row is exchange "unknown". */
  exchangeKey: boolean;
  totalEarnings: number; impressions: number;
  days: { date: string; earnings: number; impressions: number }[];
  siteDays: { date: string; site: string; earnings: number; impressions: number }[];
  /** Totals per exchange and display/native over the whole range. The per-day, per-price detail is stored in PrebidDaily. */
  exchanges: { exchange: string; format: 'display' | 'native'; earnings: number; impressions: number }[];
}

/** Which header bidding source an order belongs to, or null for everything else (house, direct, affiliate). */
export function headerBiddingSource(advertiser: string, order: string): 'prebid' | 'amazon' | null {
  if (/prebid/i.test(order) || /prebid/i.test(advertiser)) return 'prebid';
  if (/^amazon$/i.test(advertiser.trim()) || /\bA9_|\bUAM\b|_UAM_|\bTAM\b/i.test(order)) return 'amazon';
  return null;
}

/** A reported key-value as an exchange name; a request without the key has no exchange. */
export function exchangeName(value: string | undefined): string {
  const v = (value ?? '').trim().toLowerCase();
  return /^[a-z0-9][a-z0-9_.-]{0,63}$/.test(v) ? v : 'unknown';
}

/**
 * The header bidding report. SITE is "(Not applicable)" for ad server line items and Domain cannot be combined with
 * the ad server metrics and a key-value, so the website comes from the top-level ad unit (one per site, such as
 * "Boarding School Review") and is matched to the company's domains when the rows are read.
 */
export function prebidReportDefinition(range: { startDate: string; endDate: string }, currency: string, bidderKeyId: string | null) {
  return {
    reportType: 'HISTORICAL',
    dimensions: ['DATE', 'AD_UNIT_NAME_TOP_LEVEL', 'ADVERTISER_NAME', 'ORDER_NAME', 'LINE_ITEM_COST_PER_UNIT', ...(bidderKeyId ? ['CUSTOM_DIMENSION_0_VALUE'] : [])],
    ...(bidderKeyId ? { customDimensionKeyIds: [bidderKeyId] } : {}),
    // AD_SERVER_REVENUE_WITHOUT_CPD is "Ad server CPM and CPC revenue" in the Ad Manager UI.
    metrics: ['AD_SERVER_IMPRESSIONS', 'AD_SERVER_REVENUE_WITHOUT_CPD'],
    dateRange: { fixed: { startDate: dateParts(range.startDate), endDate: dateParts(range.endDate) } },
    currencyCode: currency.toUpperCase(), timeZoneSource: 'PUBLISHER',
    filters: [
      { fieldFilter: { field: { dimension: 'ORDER_NAME' }, operation: 'CONTAINS', values: HEADER_BIDDING_ORDER_HINTS.map((stringValue) => ({ stringValue })) } },
    ],
  };
}

const compact = (v: string) => v.toLowerCase().replace(/[^a-z0-9]/g, '');

/** The company domain a top-level ad unit stands for ("Boarding School Review" is boardingschoolreview.com), or null. */
export function adUnitSite(adUnit: string, domains: string[]): string | null {
  const name = compact(adUnit);
  if (!name) return null;
  for (const d of domains) {
    const host = compact(d);
    const label = compact(d.replace(/\.[a-z.]+$/i, ''));
    if (name === host || name === label || (label.length >= 6 && (name.includes(label) || label.includes(name) && name.length >= 6))) return d;
  }
  return null;
}

/**
 * Report rows as one entry per day, website, exchange, display/native and price point. Rows for orders that are not
 * header bidding are dropped; rows outside the company's websites or the dates asked for are refused.
 */
export function parsePrebidRows(rows: AdxRow[], domains: string[], range: { startDate: string; endDate: string }, withExchange: boolean): PrebidRow[] {
  const adUnitOf = (row: AdxRow) => row.dimensionValues?.[1]?.stringValue ?? '';
  // When no ad unit is named after one of the company's sites and it has only one, every row is that site.
  const anyMatch = rows.some((row) => adUnitSite(adUnitOf(row), domains));
  const fallback = !anyMatch && domains.length === 1 ? domains[0] : null;
  const out = new Map<string, PrebidRow>();
  for (const row of rows) {
    const dims = row.dimensionValues ?? [];
    const text = (i: number) => dims[i]?.stringValue ?? dims[i]?.intValue ?? '';
    const raw = text(0);
    const date = /^\d{8}$/.test(raw) ? `${raw.slice(0, 4)}-${raw.slice(4, 6)}-${raw.slice(6, 8)}` : raw;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date < range.startDate || date > range.endDate) {
      throw new CapabilityError('failed', 'Ad Manager returned data outside the requested date range.');
    }
    // Ad units for websites of other companies in the same network are skipped.
    const site = adUnitSite(text(1), domains) ?? fallback;
    if (!site) continue;
    const source = headerBiddingSource(text(2), text(3));
    if (!source) continue;
    if (row.metricValueGroups?.length !== 1) throw new CapabilityError('failed', 'Unexpected Ad Manager comparison columns.');
    const values = row.metricValueGroups[0].primaryValues;
    if (values?.length !== 2) throw new CapabilityError('failed', 'Ad Manager returned incomplete header bidding metrics.');
    const exchange = source === 'amazon' ? 'amazon' : withExchange ? exchangeName(dims[5]?.stringValue) : 'unknown';
    const format = /native/i.test(text(3)) ? 'native' : 'display';
    const cpmMicros = dims[4] ? moneyMicros(dims[4], 'LINE_ITEM_COST_PER_UNIT') : 0;
    const key = [date, site, exchange, format, cpmMicros].join('|');
    const entry = out.get(key) ?? { date, site, exchange, format, cpmMicros, impressions: 0, revenueMicros: 0 };
    entry.impressions += parseInteger(values[0], 'AD_SERVER_IMPRESSIONS');
    entry.revenueMicros += moneyMicros(values[1], 'AD_SERVER_REVENUE_WITHOUT_CPD');
    out.set(key, entry);
  }
  return [...out.values()].sort((a, b) => a.date.localeCompare(b.date) || a.site.localeCompare(b.site) || a.exchange.localeCompare(b.exchange) || a.cpmMicros - b.cpmMicros);
}

/** Daily totals (and per website) from the rows, money in hundredths. */
export function summarizePrebid(rows: PrebidRow[]) {
  const sum = (key: (r: PrebidRow) => string) => {
    const m = new Map<string, { micros: number; impressions: number; row: PrebidRow }>();
    for (const r of rows) {
      const k = key(r);
      const e = m.get(k) ?? { micros: 0, impressions: 0, row: r };
      e.micros += r.revenueMicros; e.impressions += r.impressions;
      m.set(k, e);
    }
    return [...m.values()];
  };
  const days = sum((r) => r.date).map((e) => ({ date: e.row.date, earnings: Math.round(e.micros / 10_000), impressions: e.impressions }))
    .sort((a, b) => a.date.localeCompare(b.date));
  for (const d of sum((r) => r.date)) {
    if (implausibleCpm(d.micros, d.impressions)) throw new CapabilityError('failed', `Header bidding revenue for ${d.row.date} does not fit its impressions, so it was not recorded. Its money format may have changed.`);
  }
  const siteDays = sum((r) => `${r.date}|${r.site}`).map((e) => ({ date: e.row.date, site: e.row.site, earnings: Math.round(e.micros / 10_000), impressions: e.impressions }))
    .sort((a, b) => a.date.localeCompare(b.date) || a.site.localeCompare(b.site));
  return { days, siteDays };
}

/** The numeric ID of the hb_bidder key, when it exists and is reportable as a custom dimension. */
async function bidderKeyId(scope: NetworkScope): Promise<string | null> {
  type Key = { name?: string; adTagName?: string; reportableType?: string; status?: string };
  let pageToken = '';
  for (let page = 0; page < 20; page++) {
    const query = new URLSearchParams({ pageSize: '1000', ...(pageToken ? { pageToken } : {}) });
    const res = await scope.request<{ customTargetingKeys?: Key[]; nextPageToken?: string }>(`${scope.network}/customTargetingKeys?${query}`);
    const key = (res.customTargetingKeys ?? []).find((k) => k.adTagName === PREBID_BIDDER_KEY);
    if (key) {
      const id = new RegExp(`^${scope.network}/customTargetingKeys/(\\d+)$`).exec(key.name ?? '')?.[1];
      return id && key.reportableType === 'CUSTOM_DIMENSION' && key.status !== 'INACTIVE' ? id : null;
    }
    pageToken = res.nextPageToken ?? '';
    if (!pageToken) return null;
  }
  return null;
}

/** Consecutive date windows of at most `days` days covering the range. */
export function chunkRange(range: { startDate: string; endDate: string }, days = PREBID_CHUNK_DAYS) {
  const out: { startDate: string; endDate: string }[] = [];
  const day = 86_400_000;
  for (let start = Date.parse(`${range.startDate}T00:00:00Z`), end = Date.parse(`${range.endDate}T00:00:00Z`); start <= end; start += days * day) {
    out.push({ startDate: new Date(start).toISOString().slice(0, 10), endDate: new Date(Math.min(start + (days - 1) * day, end)).toISOString().slice(0, 10) });
  }
  return out;
}

/** Replaces the stored detail for these days (and websites) with the rows just reported. */
async function storePrebidRows(ctx: CapabilityRunContext, range: { startDate: string; endDate: string }, rows: PrebidRow[], currency: string) {
  const scope = { companyId: ctx.companyId, date: { $gte: range.startDate, $lte: range.endDate } };
  await PrebidDaily.deleteMany(scope);
  if (rows.length) {
    await PrebidDaily.insertMany(rows.map((r) => ({ organizationId: ctx.organizationId, companyId: ctx.companyId, currency: currency.toLowerCase(), ...r })), { ordered: false });
  }
}

export async function admanagerPrebidRevenue(ctx: CapabilityRunContext, range: { startDate: string; endDate: string }): Promise<PrebidOutput> {
  const scope = await networkScope(ctx);
  const { site, domain, domains } = scope;
  const keyId = await bidderKeyId(scope);
  const rows: PrebidRow[] = [];
  for (const chunk of chunkRange(range)) {
    const chunkRows = await readReportWindows(chunk, async window => {
      const reportRows = await runReport(ctx, scope, {
        resourceType: 'prebid_report', label: 'Prebid', key: ['prebid', site, domains, window, keyId, ctx.access.connectionId],
        displayName: `Nucleas Prebid · ${domains.length > 1 ? `${domain} +${domains.length - 1}` : domain} · ${window.startDate}–${window.endDate}`,
        definition: prebidReportDefinition(window, scope.currency, keyId),
      });
      return parsePrebidRows(reportRows, domains, window, Boolean(keyId));
    });
    summarizePrebid(chunkRows); // refuses an implausible money format before anything is stored
    await storePrebidRows(ctx, chunk, chunkRows, scope.currency);
    for (const row of chunkRows) rows.push(row);
  }
  const { days, siteDays } = summarizePrebid(rows);
  const exchanges = new Map<string, { exchange: string; format: 'display' | 'native'; micros: number; impressions: number }>();
  for (const r of rows) {
    const e = exchanges.get(`${r.exchange}|${r.format}`) ?? { exchange: r.exchange, format: r.format, micros: 0, impressions: 0 };
    e.micros += r.revenueMicros; e.impressions += r.impressions;
    exchanges.set(`${r.exchange}|${r.format}`, e);
  }
  return { site, domain, domains, ...range, currency: scope.currency.toLowerCase(), timeZone: scope.timeZone, exchangeKey: Boolean(keyId), days, siteDays,
    exchanges: [...exchanges.values()].map((e) => ({ exchange: e.exchange, format: e.format, earnings: Math.round(e.micros / 10_000), impressions: e.impressions })).sort((a, b) => b.earnings - a.earnings),
    totalEarnings: days.reduce((n, d) => n + d.earnings, 0), impressions: days.reduce((n, d) => n + d.impressions, 0) };
}
