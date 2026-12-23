import type { SubscriptionNumbers } from './subscriptionContract';
import type { AdxOutput, PrebidOutput } from '@/lib/capabilities/adapters/admanager';
import type { TrafficOutput, SearchOutput } from '@/lib/capabilities/adapters/google';
import { SOCIAL_PLATFORMS } from './social';
import type { AdRevenueOutput } from '@/lib/capabilities/adapters/adsense';
import type { CashOutput, EmailAudienceOutput, RevenueOutput } from '@/lib/capabilities/adapters/commerce';

/**
 * Canonical business metrics. Each maps a capability's output to daily values. Lifecycle stages
 * (Ryan, 2026-09-27): Lead = gave contact info, User = signed up free, Customer = bought,
 * Subscriber = paying on a recurring plan. Metrics say which stage they measure, not which vendor.
 */

export type MetricUnit = 'count' | 'money' | 'percent' | 'position';
export type LifecycleStage = 'visitor' | 'lead' | 'user' | 'customer' | 'subscriber';

export interface MetricPoint {
  date: string;
  value: number;
  breakdown?: Record<string, number>;
}

export interface MetricDefinition {
  key: string;
  label: string;
  unit: MetricUnit;
  /** daily = per-day flow (summable); snapshot = point-in-time level (not summable). */
  kind: 'daily' | 'snapshot';
  stage?: LifecycleStage;
  capabilityId: string;
  provider: string;
  /** Higher is better (for "what changed" direction). */
  higherIsBetter: boolean;
  sensitive?: boolean;
  extract: (output: unknown, today: string) => MetricPoint[];
  /** The same values per website, when the source can tell sites apart. */
  extractSites?: (output: unknown) => (MetricPoint & { site: string })[];
}

/** Money is stored in minor units; value = USD (or the single currency present), breakdown = per currency. */
function moneyPoint(date: string, byCurrency: Record<string, number>): MetricPoint {
  const currencies = Object.keys(byCurrency);
  const value = byCurrency.usd ?? (currencies.length === 1 ? byCurrency[currencies[0]] : 0);
  return { date, value, breakdown: currencies.length ? byCurrency : undefined };
}

const traffic = (o: unknown) => o as TrafficOutput;
const search = (o: unknown) => o as SearchOutput;
const email = (o: unknown) => o as EmailAudienceOutput;
const revenue = (o: unknown) => o as RevenueOutput;
const cash = (o: unknown) => o as CashOutput;
const adx = (o: unknown) => o as AdxOutput;
/** Per-website AdX days; older receipts without the split belong to the pinned site's domain. */
const adxSiteDays = (o: unknown) => adx(o).siteDays ?? adx(o).days.map((d) => ({ ...d, site: adx(o).domain }));
const ads = (o: unknown) => o as AdRevenueOutput;
const prebid = (o: unknown) => o as PrebidOutput;

export const SUBSCRIPTIONS_PROVIDER = 'subscriptions';
export interface SubscriptionMetric extends MetricDefinition {
  /** The payment-processor metric this verified figure stands in for when a subscription source is connected. */
  replaces?: string;
  fromSubscriptions: (day: SubscriptionNumbers) => number;
}
const subscriptionMetric = (key: string, label: string, unit: MetricUnit, kind: 'daily' | 'snapshot', fromSubscriptions: SubscriptionMetric['fromSubscriptions'], extra: { replaces?: string; higherIsBetter?: boolean } = {}): SubscriptionMetric => ({
  key, label, unit, kind, stage: 'subscriber', capabilityId: 'subscriptions.analytics.read', provider: SUBSCRIPTIONS_PROVIDER, higherIsBetter: true, extract: () => [], fromSubscriptions, ...extra,
});
/** Verified subscription figures (see metrics/subscriptions.ts), stored under their own keys so a payment sync cannot overwrite them. */
export const subscriptionMetrics: SubscriptionMetric[] = [
  subscriptionMetric('subs_net', 'Net subscription revenue', 'money', 'daily', (d) => d.collectedMinor - d.refundedMinor, { replaces: 'subscriber_revenue' }),
  subscriptionMetric('subs_accounts', 'Paying accounts', 'count', 'snapshot', (d) => d.accounts, { replaces: 'subscribers_active' }),
  subscriptionMetric('subs_mrr', 'Active MRR', 'money', 'snapshot', (d) => Math.round(d.annualizedMinor / 12), { replaces: 'mrr' }),
  subscriptionMetric('subs_arr', 'ARR', 'money', 'snapshot', (d) => d.annualizedMinor, { replaces: 'yrr' }),
  subscriptionMetric('subscriptions_active', 'Active subscriptions', 'count', 'snapshot', (d) => d.subscriptions),
  subscriptionMetric('subscribers_new', 'New subscribers', 'count', 'daily', (d) => d.newAccounts),
  subscriptionMetric('subscribers_lost', 'Lost subscribers', 'count', 'daily', (d) => d.lostAccounts, { higherIsBetter: false }),
  subscriptionMetric('mrr_at_risk', 'MRR at risk', 'money', 'snapshot', (d) => Math.round(d.atRiskAnnualizedMinor / 12), { higherIsBetter: false }),
];

export const METRICS: MetricDefinition[] = [
  ...[...SOCIAL_PLATFORMS, { id: 'other', label: 'Other social' }].map(({ id, label }): MetricDefinition => ({
    key: `social_sessions_${id}`, label: `${label} sessions`, unit: 'count', kind: 'daily', capabilityId: 'analytics.traffic.read', provider: 'ga4', higherIsBetter: true,
    extract: (output) => {
      const data = traffic(output);
      if (!data.socialDays) return [];
      return data.days.map(({ date }) => ({ date, value: data.socialDays!.filter((row) => row.date === date && row.platform === id).reduce((sum, row) => sum + row.sessions, 0) }));
    },
  })),
  { key: 'sessions', label: 'Sessions', unit: 'count', kind: 'daily', stage: 'visitor', capabilityId: 'analytics.traffic.read', provider: 'ga4', higherIsBetter: true, extract: (o) => traffic(o).days.map((d) => ({ date: d.date, value: d.sessions })), extractSites: (o) => (traffic(o).siteDays ?? []).map((d) => ({ site: d.site, date: d.date, value: d.sessions })) },
  { key: 'new_visitors', label: 'New visitors', unit: 'count', kind: 'daily', stage: 'visitor', capabilityId: 'analytics.traffic.read', provider: 'ga4', higherIsBetter: true, extract: (o) => traffic(o).days.map((d) => ({ date: d.date, value: d.newUsers })), extractSites: (o) => (traffic(o).siteDays ?? []).map((d) => ({ site: d.site, date: d.date, value: d.newUsers })) },
  { key: 'total_visitors', label: 'Daily visitors (sum, not period-unique)', unit: 'count', kind: 'daily', stage: 'visitor', capabilityId: 'analytics.traffic.read', provider: 'ga4', higherIsBetter: true, extract: (o) => traffic(o).days.map((d) => ({ date: d.date, value: d.users })), extractSites: (o) => (traffic(o).siteDays ?? []).map((d) => ({ site: d.site, date: d.date, value: d.users })) },
  { key: 'ai_clicks', label: 'AI clicks', unit: 'count', kind: 'daily', stage: 'visitor', capabilityId: 'analytics.traffic.read', provider: 'ga4', higherIsBetter: true, extract: (o) => traffic(o).days.map((d) => ({ date: d.date, value: d.aiClicks ?? 0 })) },
  { key: 'page_views', label: 'Page views', unit: 'count', kind: 'daily', capabilityId: 'analytics.traffic.read', provider: 'ga4', higherIsBetter: true, extract: (o) => traffic(o).days.map((d) => ({ date: d.date, value: d.pageViews })), extractSites: (o) => (traffic(o).siteDays ?? []).map((d) => ({ site: d.site, date: d.date, value: d.pageViews })) },
  { key: 'search_clicks', label: 'Search clicks', unit: 'count', kind: 'daily', capabilityId: 'search.performance.read', provider: 'gsc', higherIsBetter: true, extract: (o) => search(o).days.map((d) => ({ date: d.date, value: d.clicks })), extractSites: (o) => (search(o).siteDays ?? []).map((d) => ({ site: d.site, date: d.date, value: d.clicks })) },
  { key: 'search_impressions', label: 'Search impressions', unit: 'count', kind: 'daily', capabilityId: 'search.performance.read', provider: 'gsc', higherIsBetter: true, extract: (o) => search(o).days.map((d) => ({ date: d.date, value: d.impressions })), extractSites: (o) => (search(o).siteDays ?? []).map((d) => ({ site: d.site, date: d.date, value: d.impressions })) },
  { key: 'leads_new', label: 'New leads', unit: 'count', kind: 'daily', stage: 'lead', capabilityId: 'email.audience.read', provider: 'brevo', higherIsBetter: true, extract: (o) => email(o).days.map((d) => ({ date: d.date, value: d.newContacts })) },
  { key: 'contacts_total', label: 'Email contacts', unit: 'count', kind: 'snapshot', stage: 'lead', capabilityId: 'email.audience.read', provider: 'brevo', higherIsBetter: true, extract: (o, today) => [{ date: today, value: email(o).totalContacts }] },
  // Fed by signed first-party events, not a provider capability (see metrics/sync.ts).
  { key: 'users_new', label: 'New users', unit: 'count', kind: 'daily', stage: 'user', capabilityId: 'internal.events.signups', provider: 'signups', higherIsBetter: true, extract: () => [] },
  { key: 'revenue_net', label: 'Net revenue', unit: 'money', kind: 'daily', capabilityId: 'payments.revenue.read', provider: 'stripe', higherIsBetter: true, extract: (o) => revenue(o).days.map((d) => moneyPoint(d.date, d.net)) },
  { key: 'subscriber_revenue', label: 'Subscriber revenue', unit: 'money', kind: 'daily', stage: 'subscriber', capabilityId: 'payments.revenue.read', provider: 'stripe', higherIsBetter: true, extract: (o) => revenue(o).days.map((d) => moneyPoint(d.date, d.subscriberRevenue ?? {})) },
  { key: 'gam_adsense_revenue', label: 'AdSense (GAM) revenue', unit: 'money', kind: 'daily', capabilityId: 'ads.gam.adsense.revenue.read', provider: 'admanager', higherIsBetter: true, extract: (o) => adx(o).days.map((d) => moneyPoint(d.date, { [adx(o).currency]: d.earnings })), extractSites: (o) => adxSiteDays(o).map((d) => ({ site: d.site, ...moneyPoint(d.date, { [adx(o).currency]: d.earnings }) })) },
  { key: 'gam_adsense_impressions', label: 'AdSense (GAM) impressions', unit: 'count', kind: 'daily', capabilityId: 'ads.gam.adsense.revenue.read', provider: 'admanager', higherIsBetter: true, extract: (o) => adx(o).days.map((d) => ({ date: d.date, value: d.impressions })), extractSites: (o) => adxSiteDays(o).map((d) => ({ site: d.site, date: d.date, value: d.impressions })) },
  { key: 'gam_adsense_clicks', label: 'AdSense (GAM) clicks', unit: 'count', kind: 'daily', capabilityId: 'ads.gam.adsense.revenue.read', provider: 'admanager', higherIsBetter: true, extract: (o) => adx(o).days.map((d) => ({ date: d.date, value: d.clicks })), extractSites: (o) => adxSiteDays(o).map((d) => ({ site: d.site, date: d.date, value: d.clicks })) },
  { key: 'adx_revenue', label: 'AdX revenue', unit: 'money', kind: 'daily', capabilityId: 'ads.adx.revenue.read', provider: 'admanager', higherIsBetter: true, extract: (o) => adx(o).days.map((d) => moneyPoint(d.date, { [adx(o).currency]: d.earnings })), extractSites: (o) => adxSiteDays(o).map((d) => ({ site: d.site, ...moneyPoint(d.date, { [adx(o).currency]: d.earnings }) })) },
  { key: 'adx_impressions', label: 'AdX impressions', unit: 'count', kind: 'daily', capabilityId: 'ads.adx.revenue.read', provider: 'admanager', higherIsBetter: true, extract: (o) => adx(o).days.map((d) => ({ date: d.date, value: d.impressions })), extractSites: (o) => adxSiteDays(o).map((d) => ({ site: d.site, date: d.date, value: d.impressions })) },
  { key: 'adx_clicks', label: 'AdX clicks', unit: 'count', kind: 'daily', capabilityId: 'ads.adx.revenue.read', provider: 'admanager', higherIsBetter: true, extract: (o) => adx(o).days.map((d) => ({ date: d.date, value: d.clicks })), extractSites: (o) => adxSiteDays(o).map((d) => ({ site: d.site, date: d.date, value: d.clicks })) },
  // Header bidding (Prebid exchanges and Amazon) won in Ad Manager, estimated as impressions × line item rate. Per-exchange detail: PrebidDaily.
  { key: 'prebid_revenue', label: 'Prebid revenue (est.)', unit: 'money', kind: 'daily', capabilityId: 'ads.prebid.revenue.read', provider: 'admanager', higherIsBetter: true, extract: (o) => prebid(o).days.map((d) => moneyPoint(d.date, { [prebid(o).currency]: d.earnings })), extractSites: (o) => prebid(o).siteDays.map((d) => ({ site: d.site, ...moneyPoint(d.date, { [prebid(o).currency]: d.earnings }) })) },
  { key: 'prebid_impressions', label: 'Prebid impressions', unit: 'count', kind: 'daily', capabilityId: 'ads.prebid.revenue.read', provider: 'admanager', higherIsBetter: true, extract: (o) => prebid(o).days.map((d) => ({ date: d.date, value: d.impressions })), extractSites: (o) => prebid(o).siteDays.map((d) => ({ site: d.site, date: d.date, value: d.impressions })) },
  { key: 'ad_revenue', label: 'AdSense revenue', unit: 'money', kind: 'daily', capabilityId: 'ads.revenue.read', provider: 'adsense', higherIsBetter: true, extract: (o) => ads(o).days.map((d) => moneyPoint(d.date, { [ads(o).currency]: d.earnings })), extractSites: (o) => (ads(o).siteDays ?? []).map((d) => ({ site: d.site, ...moneyPoint(d.date, { [ads(o).currency]: d.earnings }) })) },
  { key: 'payments', label: 'Payments', unit: 'count', kind: 'daily', stage: 'customer', capabilityId: 'payments.revenue.read', provider: 'stripe', higherIsBetter: true, extract: (o) => revenue(o).days.map((d) => ({ date: d.date, value: d.payments })) },
  { key: 'customers_new', label: 'New customers', unit: 'count', kind: 'daily', stage: 'customer', capabilityId: 'payments.revenue.read', provider: 'stripe', higherIsBetter: true, extract: (o) => revenue(o).days.map((d) => ({ date: d.date, value: d.newCustomers })) },
  { key: 'subscribers_active', label: 'Active subscribers', unit: 'count', kind: 'snapshot', stage: 'subscriber', capabilityId: 'payments.revenue.read', provider: 'stripe', higherIsBetter: true, extract: (o, today) => [{ date: today, value: revenue(o).activeSubscriptions }] },
  { key: 'mrr', label: 'MRR', unit: 'money', kind: 'snapshot', stage: 'subscriber', capabilityId: 'payments.revenue.read', provider: 'stripe', higherIsBetter: true, extract: (o, today) => [moneyPoint(today, revenue(o).mrr)] },
  { key: 'yrr', label: 'YRR', unit: 'money', kind: 'snapshot', stage: 'subscriber', capabilityId: 'payments.revenue.read', provider: 'stripe', higherIsBetter: true, extract: (o, today) => [moneyPoint(today, Object.fromEntries(Object.entries(revenue(o).mrr).map(([currency, amount]) => [currency, amount * 12])))] },
  // Fed by the company's subscription source (see metrics/subscriptions.ts).
  ...subscriptionMetrics,
  { key: 'cash_available', label: 'Cash available', unit: 'money', kind: 'snapshot', capabilityId: 'finance.cash.read', provider: 'mercury', higherIsBetter: true, sensitive: true, extract: (o, today) => [{ date: today, value: Math.round(cash(o).totalAvailable * 100) }] },
];

/** Capabilities to run for a sync, and whether each takes a day window. */
export const SYNC_CAPABILITIES: { capabilityId: string; provider: string; windowed: boolean }[] = [
  { capabilityId: 'analytics.traffic.read', provider: 'ga4', windowed: true },
  { capabilityId: 'search.performance.read', provider: 'gsc', windowed: true },
  { capabilityId: 'email.audience.read', provider: 'brevo', windowed: true },
  { capabilityId: 'payments.revenue.read', provider: 'stripe', windowed: true },
  { capabilityId: 'ads.adx.revenue.read', provider: 'admanager', windowed: true },
  { capabilityId: 'ads.gam.adsense.revenue.read', provider: 'admanager', windowed: true },
  { capabilityId: 'ads.prebid.revenue.read', provider: 'admanager', windowed: true },
  { capabilityId: 'ads.revenue.read', provider: 'adsense', windowed: true },
  { capabilityId: 'finance.cash.read', provider: 'mercury', windowed: false },
];
