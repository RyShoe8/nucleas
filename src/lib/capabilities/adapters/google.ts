import { siteKey } from '@/lib/companies/productionDomain';
import { CapabilityError, type CapabilityRunContext } from '../types';
import { providerJson } from './http';
import { socialPlatform } from '@/lib/metrics/social';

type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

/** Exchanges a Google refresh token for a short-lived access token. */
export async function refreshGoogleAccessToken(refreshToken: string, fetchImpl: FetchLike): Promise<string> {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  if (!clientId || !clientSecret) throw new CapabilityError('failed', 'Google sign-in is not configured.');
  const res = await fetchImpl('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ refresh_token: refreshToken, client_id: clientId, client_secret: clientSecret, grant_type: 'refresh_token' }),
    signal: AbortSignal.timeout(15_000),
  });
  const body = (await res.json().catch(() => ({}))) as { access_token?: string; error?: string };
  if (body.error === 'invalid_grant') throw new CapabilityError('needs_reauth', 'Google access was revoked or expired. Sign in with Google again.');
  if (!res.ok || !body.access_token) throw new CapabilityError('failed', 'Could not refresh Google access.');
  return body.access_token;
}

export function googleAccessToken(ctx: CapabilityRunContext): Promise<string> {
  return refreshGoogleAccessToken(ctx.access.credential, ctx.fetch);
}

export interface TrafficDay {
  date: string;
  sessions: number;
  users: number;
  newUsers: number;
  pageViews: number;
  aiClicks: number;
}
export interface TrafficOutput {
  propertyId: string;
  propertyIds?: string[];
  aggregationNote?: string;
  startDate: string;
  endDate: string;
  totals: Omit<TrafficDay, 'date'>;
  days: TrafficDay[];
  topChannels: { channel: string; sessions: number }[];
  socialDays?: { date: string; platform: string; sessions: number }[];
  /** The same daily numbers per website (canonical host: www. merged with the bare domain). */
  siteDays?: (TrafficDay & { site: string })[];
}

type RunReport = { rows?: { dimensionValues: { value: string }[]; metricValues: { value: string }[] }[] };

/** Referral sources that represent a visit from a generative-AI answer surface. */
export const AI_REFERRAL_SOURCES = [
  'chatgpt.com',
  'chat.openai.com',
  'claude.ai',
  'perplexity.ai',
  'gemini.google.com',
  'copilot.microsoft.com',
  'you.com',
] as const;

export async function ga4Traffic(ctx: CapabilityRunContext, range: { startDate: string; endDate: string }): Promise<TrafficOutput> {
  const ids = [...new Set((ctx.access.resources?.length ? ctx.access.resources : [ctx.access.resource!]).map(r => r.externalId))].sort();
  const token = await googleAccessToken(ctx);
  const reports: TrafficOutput[] = [];
  // Bounded, sequential reads avoid bursts against one Google account. Any failed property fails the whole result.
  for (const propertyId of ids) reports.push(await ga4PropertyTraffic(ctx, range, propertyId, token));
  if (reports.length === 1) return { ...reports[0], propertyIds: ids };
  const days = new Map<string, TrafficDay>();
  const sites = new Map<string, TrafficDay & { site: string }>();
  const social = new Map<string, { date: string; platform: string; sessions: number }>();
  const channels = new Map<string, number>();
  const add = (a: TrafficDay, b: TrafficDay) => ({ ...a, sessions: a.sessions+b.sessions, users: a.users+b.users, newUsers:a.newUsers+b.newUsers, pageViews:a.pageViews+b.pageViews, aiClicks:a.aiClicks+b.aiClicks });
  for (const report of reports) {
    for (const day of report.days) days.set(day.date, days.has(day.date) ? add(days.get(day.date)!, day) : day);
    for (const day of report.siteDays ?? []) { const key = `${day.site}|${day.date}`; sites.set(key, sites.has(key) ? { ...add(sites.get(key)!, day), site: day.site } : day); }
    for (const day of report.socialDays ?? []) { const key = `${day.platform}|${day.date}`; social.set(key, { ...day, sessions: day.sessions+(social.get(key)?.sessions ?? 0) }); }
    for (const row of report.topChannels) channels.set(row.channel, row.sessions+(channels.get(row.channel) ?? 0));
  }
  const combined = [...days.values()].sort((a,b)=>a.date.localeCompare(b.date));
  const totals = combined.reduce((a,b)=>add(a,b), {date:'',sessions:0,users:0,newUsers:0,pageViews:0,aiClicks:0});
  const {date: _date, ...counts} = totals;
  return { propertyId: ids.join(','), propertyIds: ids, ...range, totals: counts, days: combined, siteDays: [...sites.values()], socialDays: [...social.values()], topChannels: [...channels].map(([channel,sessions])=>({channel,sessions})).sort((a,b)=>b.sessions-a.sessions).slice(0,8), aggregationNote: 'Counts are summed across selected properties and reporting dates; people tracked in multiple properties are not deduplicated.' };
}

async function ga4PropertyTraffic(ctx: CapabilityRunContext, range: { startDate: string; endDate: string }, propertyId: string, token: string): Promise<TrafficOutput> {
  const url = `https://analyticsdata.googleapis.com/v1beta/properties/${encodeURIComponent(propertyId)}:runReport`;
  const headers = { authorization: `Bearer ${token}` };

  const daily = await providerJson<RunReport>(
    ctx,
    url,
    {
      method: 'POST',
      headers,
      body: JSON.stringify({
        dateRanges: [range],
        dimensions: [{ name: 'date' }],
        metrics: [{ name: 'sessions' }, { name: 'totalUsers' }, { name: 'newUsers' }, { name: 'screenPageViews' }],
        orderBys: [{ dimension: { dimensionName: 'date' } }],
        limit: 400,
      }),
    },
    'Google Analytics'
  );
  const channels = await providerJson<RunReport>(
    ctx,
    url,
    {
      method: 'POST',
      headers,
      body: JSON.stringify({
        dateRanges: [range],
        dimensions: [{ name: 'sessionDefaultChannelGroup' }],
        metrics: [{ name: 'sessions' }],
        orderBys: [{ metric: { metricName: 'sessions' }, desc: true }],
        limit: 100,
      }),
    },
    'Google Analytics'
  );
  const social = await providerJson<RunReport>(ctx, url, {
    method: 'POST', headers,
    body: JSON.stringify({ dateRanges: [range], dimensions: [{ name: 'date' }, { name: 'sessionSource' }], metrics: [{ name: 'sessions' }],
      dimensionFilter: { orGroup: { expressions: [
        { filter: { fieldName: 'sessionDefaultChannelGroup', inListFilter: { values: ['Organic Social', 'Paid Social'] } } },
        { filter: { fieldName: 'sessionSource', stringFilter: { matchType: 'FULL_REGEXP', value: '(.*\\.)?(facebook\\.com|fb\\.com|instagram\\.com|reddit\\.com|bsky\\.app|bsky\\.social|twitter\\.com|x\\.com|t\\.co|linkedin\\.com|lnkd\\.in|tiktok\\.com|youtube\\.com|youtu\\.be|threads\\.(net|com)|pinterest\\.[a-z.]+)|facebook|instagram|reddit|bluesky|twitter|linkedin|tiktok|youtube|threads|pinterest', caseSensitive: false } } },
      ] } }, limit: 10000 }),
  }, 'Google Analytics');
  const socialDays = (social.rows ?? []).flatMap((row) => {
    const date = row.dimensionValues[0]?.value ?? '';
    if (!/^\d{8}$/.test(date)) return [];
    return [{ date: `${date.slice(0, 4)}-${date.slice(4, 6)}-${date.slice(6, 8)}`, platform: socialPlatform(row.dimensionValues[1]?.value ?? ''), sessions: Number(row.metricValues[0]?.value) || 0 }];
  });
  const aiReferrals = await providerJson<RunReport>(
    ctx,
    url,
    {
      method: 'POST',
      headers,
      body: JSON.stringify({
        dateRanges: [range],
        dimensions: [{ name: 'date' }, { name: 'sessionSource' }],
        metrics: [{ name: 'sessions' }],
        dimensionFilter: {
          filter: {
            fieldName: 'sessionSource',
            inListFilter: { values: AI_REFERRAL_SOURCES, caseSensitive: false },
          },
        },
        limit: 1_000,
      }),
    },
    'Google Analytics'
  );

  const byHost = await providerJson<RunReport>(ctx, url, {
    method: 'POST', headers,
    body: JSON.stringify({ dateRanges: [range], dimensions: [{ name: 'date' }, { name: 'hostName' }], metrics: [{ name: 'sessions' }, { name: 'totalUsers' }, { name: 'newUsers' }, { name: 'screenPageViews' }], limit: 25_000 }),
  }, 'Google Analytics');
  const siteRows = new Map<string, TrafficDay & { site: string }>();
  for (const row of byHost.rows ?? []) {
    const raw = row.dimensionValues[0]?.value ?? '';
    const site = siteKey(row.dimensionValues[1]?.value ?? '');
    if (raw.length !== 8 || !site) continue;
    const date = `${raw.slice(0, 4)}-${raw.slice(4, 6)}-${raw.slice(6, 8)}`;
    const [sessions, users, newUsers, pageViews] = row.metricValues.map((m) => Number(m.value) || 0);
    const key = `${date}|${site}`;
    const prior = siteRows.get(key) ?? { date, site, sessions: 0, users: 0, newUsers: 0, pageViews: 0, aiClicks: 0 };
    siteRows.set(key, { ...prior, sessions: prior.sessions + sessions, users: prior.users + users, newUsers: prior.newUsers + newUsers, pageViews: prior.pageViews + pageViews });
  }

  const aiClicksByDate = new Map<string, number>();
  for (const row of aiReferrals.rows ?? []) {
    const rawDate = row.dimensionValues[0]?.value ?? '';
    if (rawDate.length !== 8) continue;
    const date = `${rawDate.slice(0, 4)}-${rawDate.slice(4, 6)}-${rawDate.slice(6, 8)}`;
    aiClicksByDate.set(date, (aiClicksByDate.get(date) ?? 0) + (Number(row.metricValues[0]?.value) || 0));
  }

  const days: TrafficDay[] = (daily.rows ?? []).map((r) => {
    const d = r.dimensionValues[0].value;
    const [sessions, users, newUsers, pageViews] = r.metricValues.map((m) => Number(m.value) || 0);
    const date = `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`;
    return { date, sessions, users, newUsers, pageViews, aiClicks: aiClicksByDate.get(date) ?? 0 };
  });
  const totals = days.reduce(
    (t, d) => ({ sessions: t.sessions + d.sessions, users: t.users + d.users, newUsers: t.newUsers + d.newUsers, pageViews: t.pageViews + d.pageViews, aiClicks: t.aiClicks + d.aiClicks }),
    { sessions: 0, users: 0, newUsers: 0, pageViews: 0, aiClicks: 0 }
  );
  return {
    propertyId,
    ...range,
    // Daily users summed over a range over-counts returning visitors; labelled as such in the UI.
    totals,
    days,
    socialDays,
    siteDays: [...siteRows.values()],
    topChannels: (channels.rows ?? []).map((r) => ({ channel: r.dimensionValues[0].value, sessions: Number(r.metricValues[0].value) || 0 })),
  };
}

export interface SearchOutput {
  siteUrl: string;
  startDate: string;
  endDate: string;
  totals: { clicks: number; impressions: number; ctr: number; position: number };
  days: { date: string; clicks: number; impressions: number }[];
  topQueries: { query: string; clicks: number; impressions: number; position: number }[];
  /** Daily clicks and impressions per website (from each page's host), for domain properties covering several sites. */
  siteDays?: { date: string; site: string; clicks: number; impressions: number }[];
}

type GscRows = { rows?: { keys: string[]; clicks: number; impressions: number; ctr: number; position: number }[] };

export async function gscPerformance(ctx: CapabilityRunContext, range: { startDate: string; endDate: string }): Promise<SearchOutput> {
  const siteUrl = ctx.access.resource!.externalId;
  const token = await googleAccessToken(ctx);
  const url = `https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(siteUrl)}/searchAnalytics/query`;
  const headers = { authorization: `Bearer ${token}` };

  const byDate = await providerJson<GscRows>(ctx, url, { method: 'POST', headers, body: JSON.stringify({ ...range, dimensions: ['date'], rowLimit: 400 }) }, 'Search Console');
  const byQuery = await providerJson<GscRows>(ctx, url, { method: 'POST', headers, body: JSON.stringify({ ...range, dimensions: ['query'], rowLimit: 10 }) }, 'Search Console');
  const total = await providerJson<GscRows>(ctx, url, { method: 'POST', headers, body: JSON.stringify({ ...range, rowLimit: 1 }) }, 'Search Console');

  // Per site: Search Console has no host dimension, so pages are read and grouped by their host (paged, bounded).
  const perSite = new Map<string, { date: string; site: string; clicks: number; impressions: number }>();
  for (let page = 0; page < 4; page += 1) {
    const rows = await providerJson<GscRows>(ctx, url, { method: 'POST', headers, body: JSON.stringify({ ...range, dimensions: ['date', 'page'], rowLimit: 25_000, startRow: page * 25_000 }) }, 'Search Console').catch(() => ({ rows: [] }) as GscRows);
    for (const r of rows.rows ?? []) {
      const site = siteKey(r.keys[1]);
      if (!site) continue;
      const key = `${r.keys[0]}|${site}`;
      const prior = perSite.get(key) ?? { date: r.keys[0], site, clicks: 0, impressions: 0 };
      perSite.set(key, { ...prior, clicks: prior.clicks + r.clicks, impressions: prior.impressions + r.impressions });
    }
    if ((rows.rows?.length ?? 0) < 25_000) break;
  }

  const t = total.rows?.[0];
  return {
    siteUrl,
    siteDays: [...perSite.values()],
    ...range,
    totals: {
      clicks: t?.clicks ?? 0,
      impressions: t?.impressions ?? 0,
      ctr: t ? Math.round(t.ctr * 10000) / 100 : 0,
      position: t ? Math.round(t.position * 10) / 10 : 0,
    },
    days: (byDate.rows ?? []).map((r) => ({ date: r.keys[0], clicks: r.clicks, impressions: r.impressions })),
    topQueries: (byQuery.rows ?? []).map((r) => ({ query: r.keys[0], clicks: r.clicks, impressions: r.impressions, position: Math.round(r.position * 10) / 10 })),
  };
}
