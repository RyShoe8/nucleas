import { Types } from 'mongoose';
import { MetricSnapshot } from '@/lib/models/Metric';
import { IntegrationConnection } from '@/lib/models/Integration';
import { SubscriptionDaily, SubscriptionSource } from '@/lib/models/SubscriptionReporting';
import { getCompanyProfile, type CompanyViewer } from '@/lib/companies/companyProfile';
import { SUBSCRIPTION_NUMBERS, type SubscriptionNumbers, type SubscriptionReport } from './subscriptionContract';
import { SUBSCRIPTIONS_PROVIDER, subscriptionMetrics } from './catalog';
import { periodDates } from './period';

const DAY = 86_400_000;
export const SUBSCRIPTION_BACKFILL_DAYS = 180;
/** Corrections can land on older days, so the recent history is read again once a day. */
export const SUBSCRIPTION_RECONCILE_DAYS = 90;
const RECONCILE_EVERY_MS = 20 * 60 * 60 * 1000;
const REFRESH_DAYS = 3;

/** Monthly value from an exact yearly sum: rounded once, after adding up. */
export const monthly = (annualizedMinor: number) => Math.round(annualizedMinor / 12);
const isoDay = (t: number) => new Date(t).toISOString().slice(0, 10);

type SourceLean = {
  sourceId: string; name: string; currency: string; products: SubscriptionReport['products']; plans: SubscriptionReport['plans'];
  current: SubscriptionReport['current']; warnings: string[]; coverageFrom: string; coverageTo: string; syncedAt: Date; reconciledAt: Date;
};
export const readSubscriptionSource = (companyId: Types.ObjectId) => SubscriptionSource.findOne({ companyId }).lean<SourceLean>();

/** How many completed days the next sync reads. Always reaches back over any days an outage missed. */
export function subscriptionSyncDays(source: Pick<SourceLean, 'coverageTo' | 'reconciledAt'> | null, now: Date): number {
  if (!source) return SUBSCRIPTION_BACKFILL_DAYS;
  const missed = Math.ceil((Date.parse(isoDay(now.getTime())) - Date.parse(source.coverageTo)) / DAY);
  const usual = now.getTime() - source.reconciledAt.getTime() > RECONCILE_EVERY_MS ? SUBSCRIPTION_RECONCILE_DAYS : REFRESH_DAYS;
  return Math.min(Math.max(usual, missed + REFRESH_DAYS), 365);
}

const empty = Object.fromEntries(SUBSCRIPTION_NUMBERS.map((key) => [key, 0])) as SubscriptionNumbers;

export async function clearSubscriptionData(companyId: Types.ObjectId) {
  await SubscriptionDaily.deleteMany({ companyId });
  await MetricSnapshot.deleteMany({ companyId, metricKey: { $in: subscriptionMetrics.map((m) => m.key) } });
  await SubscriptionSource.deleteOne({ companyId });
}

/** Stores one validated report. Repeating it changes nothing; a correction replaces the days it covers. */
export async function storeSubscriptionReport(organizationId: Types.ObjectId, companyId: Types.ObjectId, report: SubscriptionReport, receiptId: string, now: Date, reconciled: boolean): Promise<number> {
  const { coverage } = report;
  if (!coverage) return 0;
  const totals = new Map(report.rows.filter((r) => r.product === null).map((r) => [r.date, r]));
  await SubscriptionDaily.bulkWrite(report.rows.map(({ date, product, plan, ...numbers }) => ({
    updateOne: {
      filter: { companyId, date, product: product ?? '', plan: plan ?? '' },
      update: { $set: { organizationId, ...numbers, revision: receiptId } },
      upsert: true,
    },
  })), { ordered: false });
  await SubscriptionDaily.deleteMany({ companyId, date: { $gte: coverage.from, $lte: coverage.to }, revision: { $ne: receiptId } });

  const ops = [];
  for (let t = Date.parse(coverage.from); t <= Date.parse(coverage.to); t += DAY) {
    const date = isoDay(t);
    const row = totals.get(date) ?? empty;
    for (const metric of subscriptionMetrics) {
      const value = metric.fromSubscriptions(row);
      ops.push({ updateOne: {
        filter: { companyId, metricKey: metric.key, date },
        update: { $set: { organizationId, value, breakdown: metric.unit === 'money' ? { [report.currency.toLowerCase()]: value } : null, invocationId: new Types.ObjectId(receiptId) } },
        upsert: true,
      } });
    }
  }
  await MetricSnapshot.bulkWrite(ops, { ordered: false });

  const previous = await readSubscriptionSource(companyId);
  const plans = new Map([...(previous?.plans ?? []), ...report.plans].map((p) => [`${p.product}|${p.id}`, p]));
  await SubscriptionSource.updateOne({ companyId }, { $set: {
    organizationId, sourceId: report.source.id, name: report.source.name, currency: report.currency, products: report.products,
    // Retired plans keep their names for the days they were sold.
    plans: [...plans.values()], current: report.current, warnings: report.warnings,
    coverageFrom: previous && previous.coverageFrom < coverage.from ? previous.coverageFrom : coverage.from,
    coverageTo: previous && previous.coverageTo > coverage.to ? previous.coverageTo : coverage.to,
    syncedAt: now, ...(reconciled || !previous ? { reconciledAt: now } : {}),
  } }, { upsert: true });
  return report.rows.length + ops.length;
}

/** Companies whose figures come from a subscription source. An outage keeps it: definitions never switch silently. */
export async function subscriptionCompanies(companyIds: Types.ObjectId[]): Promise<Set<string>> {
  const rows = await IntegrationConnection.find({ companyId: { $in: companyIds }, provider: SUBSCRIPTIONS_PROVIDER, status: { $in: ['connected', 'error', 'needs_reauth'] } })
    .select('companyId').lean<{ companyId: Types.ObjectId }[]>();
  return new Set(rows.map((r) => String(r.companyId)));
}

export interface SubscriptionLine {
  id: string;
  name: string;
  /** At the close of `closeDate`. */
  accounts: number; subscriptions: number; mrr: number; arr: number; capacity: number; capacityUnit?: string;
  atRiskAccounts: number; atRiskMrr: number;
  /** During the period, excluding tax. */
  collected: number; refunded: number; net: number; tax: number; disputed: number;
  newAccounts: number; returnedAccounts: number; lostAccounts: number; valueIncreases: number; valueDecreases: number; failedRenewals: number;
  complimentary?: number;
  plans?: SubscriptionLine[];
}
export interface SubscriptionView {
  source: string; currency: string; start: string; end: string;
  /** The day balances are for; null when the source has no data in the period. */
  closeDate: string | null;
  coveredDays: number; days: number;
  syncedAt: string; reconciledAt: string; historyFrom: string;
  total: SubscriptionLine; products: SubscriptionLine[];
  /** Customers lost, out of everyone held at the start or gained since (Stripe's formula). Null without a complete period. */
  churn: { lost: number; base: number } | null;
  scheduledCancellations: number; scheduledCancellationMrr: number;
  warnings: string[];
}

const FLOWS = ['collectedMinor', 'refundedMinor', 'taxMinor', 'disputedMinor', 'newAccounts', 'returnedAccounts', 'lostAccounts', 'valueIncreases', 'valueDecreases', 'failedRenewals'] as const;

export async function getSubscriptionView(viewer: CompanyViewer, companyId: string, options: { periodDays: number; through?: string; now?: Date }): Promise<SubscriptionView | null | 'not_connected'> {
  if (!(await getCompanyProfile(viewer, companyId))) return null;
  const cid = new Types.ObjectId(companyId);
  const [source, connected] = await Promise.all([readSubscriptionSource(cid), subscriptionCompanies([cid])]);
  if (!source || !connected.has(companyId)) return 'not_connected';
  const now = options.through ? new Date(Date.parse(options.through) + DAY) : options.now ?? new Date();
  const dates = periodDates(options.periodDays, now);
  const start = dates[0], end = dates.at(-1)!;
  const covered = dates.filter((d) => d >= source.coverageFrom && d <= source.coverageTo);
  const closeDate = covered.at(-1) ?? null;

  const [flows, balances, opening] = await Promise.all([
    SubscriptionDaily.aggregate<{ _id: { product: string; plan: string } } & SubscriptionNumbers>([
      { $match: { companyId: cid, date: { $gte: start, $lte: end } } },
      { $group: { _id: { product: '$product', plan: '$plan' }, ...Object.fromEntries(FLOWS.map((key) => [key, { $sum: `$${key}` }])) } },
    ]),
    closeDate ? SubscriptionDaily.find({ companyId: cid, date: closeDate }).lean<({ product: string; plan: string } & SubscriptionNumbers)[]>() : [],
    SubscriptionDaily.findOne({ companyId: cid, date: isoDay(Date.parse(start) - DAY), product: '', plan: '' }).lean<SubscriptionNumbers>(),
  ]);
  const line = (product: string, plan: string, name: string, capacityUnit?: string): SubscriptionLine => {
    const f = flows.find((r) => r._id.product === product && r._id.plan === plan) ?? empty;
    const b = balances.find((r) => r.product === product && r.plan === plan) ?? empty;
    return {
      id: plan || product, name, accounts: b.accounts, subscriptions: b.subscriptions, mrr: monthly(b.annualizedMinor), arr: b.annualizedMinor, capacity: b.capacity, capacityUnit,
      atRiskAccounts: b.atRiskAccounts, atRiskMrr: monthly(b.atRiskAnnualizedMinor),
      collected: f.collectedMinor, refunded: f.refundedMinor, net: f.collectedMinor - f.refundedMinor, tax: f.taxMinor, disputed: f.disputedMinor,
      newAccounts: f.newAccounts, returnedAccounts: f.returnedAccounts, lostAccounts: f.lostAccounts,
      valueIncreases: f.valueIncreases, valueDecreases: f.valueDecreases, failedRenewals: f.failedRenewals,
    };
  };
  const products = source.products.map((p) => {
    const keys = new Set([...flows.map((r) => r._id), ...balances].filter((r) => r.product === p.id && r.plan).map((r) => r.plan));
    return {
      ...line(p.id, '', p.name, p.capacityUnit),
      complimentary: source.current.complimentary?.find((c) => c.product === p.id)?.accounts ?? 0,
      plans: [...keys].map((plan) => line(p.id, plan, source.plans.find((x) => x.product === p.id && x.id === plan)?.name ?? plan, p.capacityUnit)).sort((a, b) => b.mrr - a.mrr || b.net - a.net),
    };
  });
  const total = line('', '', 'All products');
  const openingAccounts = opening ? opening.accounts + opening.atRiskAccounts : 0;
  const churnBase = openingAccounts + total.newAccounts + total.returnedAccounts;
  const openingKnown = isoDay(Date.parse(start) - DAY) >= source.coverageFrom;
  return {
    source: source.name, currency: source.currency, start, end, closeDate, coveredDays: covered.length, days: dates.length,
    syncedAt: source.syncedAt.toISOString(), reconciledAt: source.reconciledAt.toISOString(), historyFrom: source.coverageFrom,
    total, products,
    churn: openingKnown && covered.length === dates.length && churnBase > 0 ? { lost: total.lostAccounts, base: churnBase } : null,
    scheduledCancellations: source.current.scheduledCancellations ?? 0,
    scheduledCancellationMrr: monthly(source.current.scheduledCancellationAnnualizedMinor ?? 0),
    warnings: source.warnings ?? [],
  };
}
