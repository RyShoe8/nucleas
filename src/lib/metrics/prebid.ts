import { Types } from 'mongoose';
import { PrebidDaily } from '@/lib/models/PrebidDaily';
import { MetricSiteSnapshot, MetricSnapshot } from '@/lib/models/Metric';
import { getCompanyProfile, type CompanyViewer } from '@/lib/companies/companyProfile';
import { siteKey } from '@/lib/companies/productionDomain';
import { periodDates } from './period';

export interface ExchangeTotal {
  exchange: string;
  impressions: number;
  /** Hundredths of the currency. */
  revenue: number;
  display: { impressions: number; revenue: number };
  native: { impressions: number; revenue: number };
}
export interface PriceBucket { cpm: number; impressions: number; revenue: number }
export interface PrebidView {
  start: string; end: string; currency: string | null; site: string | null;
  exchanges: ExchangeTotal[];
  /** AdX over the same days, so it can be compared with the exchanges. Null when AdX is not reporting. */
  adx: { impressions: number; revenue: number } | null;
  /** For one exchange: its price points, highest revenue first. */
  buckets?: PriceBucket[];
}

const hundredths = (micros: number) => Math.round(micros / 10_000);

/** Header bidding revenue per exchange (display and native kept apart) for the chosen days. */
export async function getPrebidView(
  viewer: CompanyViewer, companyId: string,
  options: { periodDays: number; through?: string; site?: string | null; exchange?: string | null; now?: Date },
): Promise<PrebidView | null> {
  const profile = await getCompanyProfile(viewer, companyId);
  if (!profile) return null;
  const now = options.through ? new Date(Date.parse(`${options.through}T00:00:00Z`) + 86_400_000) : options.now ?? new Date();
  const dates = periodDates(options.periodDays, now);
  const start = dates[0];
  const end = dates.at(-1)!;
  const cid = new Types.ObjectId(companyId);
  const site = options.site ? siteKey(options.site) : null;
  const match = { companyId: cid, date: { $gte: start, $lte: end }, ...(site ? { site } : {}) };

  const rows = await PrebidDaily.aggregate<{ _id: { exchange: string; format: string; currency: string }; impressions: number; micros: number }>([
    { $match: match },
    { $group: { _id: { exchange: '$exchange', format: '$format', currency: '$currency' }, impressions: { $sum: '$impressions' }, micros: { $sum: '$revenueMicros' } } },
  ]);
  const currencies = [...new Set(rows.map((r) => r._id.currency))];
  const byExchange = new Map<string, ExchangeTotal>();
  for (const r of rows) {
    const e = byExchange.get(r._id.exchange) ?? { exchange: r._id.exchange, impressions: 0, revenue: 0, display: { impressions: 0, revenue: 0 }, native: { impressions: 0, revenue: 0 } };
    const part = r._id.format === 'native' ? e.native : e.display;
    part.impressions += r.impressions;
    part.revenue += hundredths(r.micros);
    e.impressions += r.impressions;
    e.revenue += hundredths(r.micros);
    byExchange.set(r._id.exchange, e);
  }

  const snapshots = site ? MetricSiteSnapshot : MetricSnapshot;
  const adxRows = await (snapshots as typeof MetricSnapshot).find({ companyId: cid, ...(site ? { site } : {}), metricKey: { $in: ['adx_revenue', 'adx_impressions'] }, date: { $gte: start, $lte: end } })
    .select('metricKey value').lean<{ metricKey: string; value: number }[]>();
  const adx = adxRows.length ? {
    revenue: adxRows.filter((r) => r.metricKey === 'adx_revenue').reduce((n, r) => n + r.value, 0),
    impressions: adxRows.filter((r) => r.metricKey === 'adx_impressions').reduce((n, r) => n + r.value, 0),
  } : null;

  let buckets: PriceBucket[] | undefined;
  if (options.exchange) {
    const b = await PrebidDaily.aggregate<{ _id: number; impressions: number; micros: number }>([
      { $match: { ...match, exchange: options.exchange } },
      { $group: { _id: '$cpmMicros', impressions: { $sum: '$impressions' }, micros: { $sum: '$revenueMicros' } } },
    ]);
    buckets = b.map((x) => ({ cpm: hundredths(x._id), impressions: x.impressions, revenue: hundredths(x.micros) })).sort((a, c) => c.revenue - a.revenue || c.impressions - a.impressions);
  }

  return {
    start, end, site, currency: currencies.length === 1 ? currencies[0].toUpperCase() : null,
    exchanges: [...byExchange.values()].sort((a, b) => b.revenue - a.revenue || b.impressions - a.impressions),
    adx, ...(buckets ? { buckets } : {}),
  };
}
