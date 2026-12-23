import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import mongoose, { Types } from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server-core';
import Client from '@/lib/models/Client';
import { IntegrationConnection, IntegrationSecret } from '@/lib/models/Integration';
import { CapabilityInvocation } from '@/lib/models/Capability';
import { MetricSnapshot, MetricSyncState } from '@/lib/models/Metric';
import { SubscriptionDaily, SubscriptionSource } from '@/lib/models/SubscriptionReporting';
import { sealSecret } from '@/lib/security/secretBox';
import { verifyCredential } from '@/lib/integrations/verifyCredential';
import type { CompanyViewer } from '@/lib/companies/companyProfile';
import playbound from './fixtures/playbound-december.json';
import { subscriptionReportSchema, type SubscriptionReport } from './subscriptionContract';
import { getCompanyMetrics, getTodayOverview } from './query';
import { getSubscriptionView, subscriptionSyncDays } from './subscriptions';
import { runCompanySync } from './sync';

const orgId = new Types.ObjectId();
const admin: CompanyViewer = { userId: String(new Types.ObjectId()), organizationId: orgId, employeeId: null, role: 'Administrator' };
const NOW = new Date('2027-01-01T15:00:00Z');
const BASE = 'https://playbound.club/api/integrations/nucleas/subscriptions/v1';
const TOKEN = 'reporting-token-0123456789';
let replica: MongoMemoryReplSet;
let companyId: Types.ObjectId;

type Feed = Omit<SubscriptionReport, 'coverage'>;
/** A source with all of its history, answering whatever window it is asked for. */
const source = (feed: Feed = playbound as unknown as Feed) => vi.fn(async (raw: string, init?: RequestInit) => {
  const url = new URL(raw);
  if (url.hostname === 'api.stripe.com') {
    const data = url.pathname.endsWith('/charges') ? [{ id: 'ch', amount: 7900, amount_refunded: 0, currency: 'usd', paid: true, status: 'succeeded', created: Date.parse('2026-12-31T09:00:00Z') / 1000 }]
      : url.pathname.endsWith('/subscriptions') ? [{ id: 's', items: { data: [{ price: { unit_amount: 99900, currency: 'usd', recurring: { interval: 'month', interval_count: 1 } } }] } }] : [];
    return Response.json({ data, has_more: false });
  }
  if (url.origin + url.pathname !== `${BASE}/daily`) throw new Error(`Unexpected ${raw}`);
  if (new Headers(init?.headers).get('authorization') !== `Bearer ${TOKEN}`) return Response.json({}, { status: 401 });
  const from = url.searchParams.get('from')!, to = url.searchParams.get('to')!;
  return Response.json({ ...feed, coverage: { from, to }, rows: feed.rows.filter((r) => r.date >= from && r.date <= to) });
});
async function connect(provider: string, credential: string) {
  const secret = await IntegrationSecret.create({ organizationId: orgId, provider, sealed: sealSecret(`integration:${provider}`, credential) });
  return IntegrationConnection.create({ organizationId: orgId, companyId, provider, scope: 'company', status: 'connected', source: 'manual', secretId: secret._id });
}
const sync = (fetchImpl: ReturnType<typeof source>, now = NOW) => runCompanySync({ _id: companyId, organizationId: orgId }, { now, force: true, fetchImpl: fetchImpl as never });
const december = async (id = companyId) => Object.fromEntries((await getCompanyMetrics(admin, String(id), { periodDays: 31, through: '2026-12-31' }))!.metrics.map((m) => [m.key, m]));

beforeAll(async () => {
  vi.stubEnv('NUCLEAS_SECRETS_KEY', 'subscriptions-test-key');
  replica = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: 'wiredTiger', ip: '127.0.0.1' } });
  await mongoose.connect(replica.getUri('nucleas_subscriptions_test'));
  await Promise.all([MetricSnapshot.syncIndexes(), SubscriptionDaily.syncIndexes(), SubscriptionSource.syncIndexes(), IntegrationConnection.syncIndexes()]);
}, 120_000);
afterAll(async () => { vi.unstubAllEnvs(); await mongoose.disconnect(); await replica?.stop(); });
beforeEach(async () => {
  await Promise.all([Client, IntegrationConnection, IntegrationSecret, CapabilityInvocation, MetricSnapshot, MetricSyncState, SubscriptionDaily, SubscriptionSource].map((m) => (m as typeof Client).deleteMany({})));
  const company = await Client.create({ organizationId: orgId, name: 'PlayBound', domain: 'playbound.club', createdBy: new Types.ObjectId(admin.userId), userId: new Types.ObjectId(admin.userId) } as never);
  companyId = (company as unknown as { _id: Types.ObjectId })._id;
});

describe('subscription analytics', () => {
  it('shows the worked example from PlayBound without Stripe connected', async () => {
    await connect('subscriptions', `${BASE} ${TOKEN}`);
    const fetchImpl = source();
    expect((await sync(fetchImpl)).result?.results).toEqual([{ capabilityId: 'subscriptions.analytics.read', title: 'Subscription analytics', status: 'succeeded' }]);
    expect(fetchImpl).toHaveBeenCalledTimes(2); // 180 days, 90 at a time
    const m = await december();
    expect(m.subscriber_revenue).toMatchObject({ label: 'Net subscription revenue', current: 6900, currency: 'USD', source: 'Subscription analytics', previous: 0 });
    expect(m.revenue_total).toMatchObject({ current: 6900 });
    expect(m.subscribers_active).toMatchObject({ label: 'Paying accounts', current: 1, asOf: '2026-12-31' });
    expect(m.subscriptions_active.current).toBe(2);
    expect(m.mrr).toMatchObject({ label: 'Active MRR', current: 1483 });
    expect(m.yrr).toMatchObject({ label: 'ARR', current: 17800 });
    expect(Object.keys(m).filter((k) => k.startsWith('subs_'))).toEqual([]);

    const view = await getSubscriptionView(admin, String(companyId), { periodDays: 31, through: '2026-12-31' });
    if (!view || view === 'not_connected') throw new Error('expected a view');
    expect(view.total).toMatchObject({ accounts: 1, subscriptions: 2, net: 6900, collected: 7900, refunded: 1000, mrr: 1483, arr: 17800, newAccounts: 1 });
    expect(view.products.map((p) => [p.name, p.accounts, p.net, p.mrr])).toEqual([['Multi Pass', 1, 900, 900], ['Arena', 0, 0, 0], ['Forge + Orbit', 1, 6000, 583]]);
    expect(view.products[2].plans).toMatchObject([{ name: '3 machines, yearly', capacity: 3, net: 6000 }]);
    expect(view.products[0].complimentary).toBe(2);

    const today = (await getTodayOverview(admin, { now: NOW })).rows[0];
    expect([today.metrics.mrr.current, today.metrics.subscribers_active.current]).toEqual([1483, 1]);
  });

  it('compares balances with the close before the period', async () => {
    await connect('subscriptions', `${BASE} ${TOKEN}`);
    await sync(source());
    const from2 = (await getCompanyMetrics(admin, String(companyId), { periodDays: 30, through: '2026-12-31' }))!.metrics.find((x) => x.key === 'mrr')!;
    expect(from2).toMatchObject({ current: 1483, previous: 1483, change: 0 });
    expect((await december()).mrr).toMatchObject({ previous: 0, change: null });
  });

  it('counts overlapping Stripe payments once and keeps the verified figures in place', async () => {
    await connect('subscriptions', `${BASE} ${TOKEN}`);
    await connect('stripe', 'rk_live_x');
    await sync(source());
    const m = await december();
    expect(m.revenue_total.current).toBe(m.revenue_net.current);
    expect(m.revenue_net.current).toBe(7900);
    expect(m.subscriber_revenue).toMatchObject({ current: 6900, note: expect.stringContaining('Not added to total revenue') });
    expect(m.mrr.current).toBe(1483);
  });

  it('keeps earlier figures through an outage, never switching to Stripe, and catches up on missed days', async () => {
    const connection = await connect('subscriptions', `${BASE} ${TOKEN}`);
    await sync(source());
    const down = vi.fn(async () => new Response('', { status: 503 }));
    const later = new Date('2027-01-08T15:00:00Z');
    expect((await sync(down as never, later)).result?.results[0]).toMatchObject({ status: 'failed', error: expect.stringContaining('503') });
    expect((await december()).mrr.current).toBe(1483);
    expect(await SubscriptionDaily.countDocuments({ date: { $gt: '2026-12-31' } })).toBe(0);
    expect(await MetricSnapshot.countDocuments({ metricKey: 'subs_net', date: { $gt: '2026-12-31' } })).toBe(0);
    expect(subscriptionSyncDays({ coverageTo: '2026-12-31', reconciledAt: later }, later)).toBe(11);

    const denied = vi.fn(async () => new Response('', { status: 401 }));
    await sync(denied as never, later);
    expect((await IntegrationConnection.findById(connection._id).lean())?.status).toBe('needs_reauth');
    expect((await december()).mrr.source).toBe('Subscription analytics');
    await IntegrationConnection.updateOne({ _id: connection._id }, { $set: { status: 'disabled' } });
    expect((await december()).mrr).toBeUndefined();
    expect(await getSubscriptionView(admin, String(companyId), { periodDays: 7 })).toBe('not_connected');
  });

  it('is unchanged by a repeat sync and replaces days a correction removes', async () => {
    await connect('subscriptions', `${BASE} ${TOKEN}`);
    await sync(source());
    const before = await SubscriptionDaily.countDocuments();
    await sync(source());
    expect(await SubscriptionDaily.countDocuments()).toBe(before);
    const feed = playbound as unknown as Feed;
    // The license turns out to be a mistake: only the pass remains.
    const rows = feed.rows.filter((r) => r.product === 'multi_pass').flatMap((r) => (r.plan ? [r] : [r, { ...r, product: null }]));
    await sync(source({ ...feed, rows }), new Date('2027-01-02T15:00:00Z'));
    expect(await SubscriptionDaily.countDocuments({ product: 'machine_license' })).toBe(0);
    expect((await december()).subscriber_revenue.current).toBe(900);
  });

  it('starts over when another business answers behind the same connection', async () => {
    await connect('subscriptions', `${BASE} ${TOKEN}`);
    await sync(source());
    const gym: Feed = { ...(playbound as unknown as Feed), source: { id: 'gym', name: 'Corner Gym', environment: 'live' }, currency: 'EUR', products: [{ id: 'membership', name: 'Membership' }],
      plans: [{ id: 'annual', product: 'membership', name: 'Annual', interval: 'year', intervalCount: 1 }], current: { complimentary: [], scheduledCancellations: 0, scheduledCancellationAnnualizedMinor: 0 },
      rows: [null, 'membership', 'annual'].map((p, i) => ({ ...(playbound.rows[0] as SubscriptionReport['rows'][number]), date: '2026-12-31', product: i ? 'membership' : null, plan: i === 2 ? p : null, accounts: 3, subscriptions: 3, annualizedMinor: 36000, capacity: 0, collectedMinor: 36000, newAccounts: 0 })) };
    await sync(source(gym));
    expect(await SubscriptionDaily.distinct('product')).toEqual(['', 'membership']);
    expect((await december()).mrr).toMatchObject({ current: 3000, currency: 'EUR' });
    expect((await december()).subscriber_revenue.current).toBe(36000);
  });

  it('keeps one company out of another', async () => {
    await connect('subscriptions', `${BASE} ${TOKEN}`);
    await sync(source());
    const outsider: CompanyViewer = { ...admin, organizationId: new Types.ObjectId() };
    expect(await getSubscriptionView(outsider, String(companyId), { periodDays: 7 })).toBeNull();
    expect(await getCompanyMetrics(outsider, String(companyId))).toBeNull();
  });
});

describe('connecting a source', () => {
  it('confirms the business before saving and explains what is wrong otherwise', async () => {
    const verify = (credential: string, fetchImpl: unknown = source()) => verifyCredential('subscriptions', credential, fetchImpl as never);
    expect(await verify(`${BASE}/ ${TOKEN}`)).toEqual({ ok: true, accountLabel: 'PlayBound · Multi Pass, Arena, Forge + Orbit · USD' });
    expect(await verify(`${BASE} wrong-token-0123456789`)).toMatchObject({ ok: false, message: 'The source rejected this token.' });
    expect(await verify(TOKEN)).toMatchObject({ ok: false, reason: 'invalid_credential' });
    expect(await verify(`http://playbound.club/x ${TOKEN}`)).toMatchObject({ ok: false });
    expect(await verify(`https://127.0.0.1/x ${TOKEN}`)).toMatchObject({ ok: false });
    expect(await verify(`${BASE} ${TOKEN}`, source({ ...(playbound as unknown as Feed), source: { id: 'playbound', name: 'PlayBound', environment: 'test' } }))).toMatchObject({ ok: false, message: expect.stringContaining('test data') });
  });
});

describe('the report contract', () => {
  const parse = (change: (r: SubscriptionReport) => void) => { const copy = structuredClone(playbound) as unknown as SubscriptionReport; change(copy); return subscriptionReportSchema.safeParse(copy); };
  it.each<[string, (r: SubscriptionReport) => void]>([
    ['money that does not add up', (r) => { r.rows[0].collectedMinor += 1; }],
    ['people counted twice', (r) => { r.rows[0].accounts = 3; r.rows[0].subscriptions = 3; }],
    ['a repeated row', (r) => { r.rows.push(r.rows[0]); }],
    ['days outside coverage', (r) => { r.coverage = { from: '2026-12-02', to: '2026-12-31' }; }],
    ['a breakdown without its total', (r) => { r.rows = r.rows.filter((x) => x.product !== null); }],
    ['an unlisted product', (r) => { r.products = r.products.slice(1); }],
    ['a currency without cents', (r) => { r.currency = 'JPY'; }],
    ['another version', (r) => { (r as { schema: string }).schema = 'nucleas.subscriptions.v2'; }],
  ])('rejects %s', (_, change) => { expect(parse(change).success).toBe(false); });
  it('accepts what PlayBound sends', () => { expect(parse(() => {}).success).toBe(true); });
});
