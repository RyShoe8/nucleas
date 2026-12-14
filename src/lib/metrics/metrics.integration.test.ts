import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import mongoose, { Types } from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server-core';
import Client from '@/lib/models/Client';
import Project from '@/lib/models/Project';
import { ExternalResource, IntegrationConnection, IntegrationSecret } from '@/lib/models/Integration';
import { CapabilityInvocation } from '@/lib/models/Capability';
import { MetricSiteSnapshot, MetricSnapshot, MetricSyncState } from '@/lib/models/Metric';
import { sealSecret } from '@/lib/security/secretBox';
import type { CompanyViewer } from '@/lib/companies/companyProfile';
import { processMetricSync, runCompanySync, syncCompanyMetrics, windowDates } from './sync';
import { refetchSiteHistory } from './siteHistory';
import { getCompanyMetrics, getTodayOverview, whatChanged, type MetricView } from './query';

let replica: MongoMemoryReplSet;
const orgId = new Types.ObjectId();
const admin: CompanyViewer = { userId: String(new Types.ObjectId()), organizationId: orgId, employeeId: null, role: 'Administrator' };
const NOW = new Date('2026-09-28T15:00:00Z');
let companyId: Types.ObjectId;

beforeAll(async () => {
  vi.stubEnv('NUCLEAS_SECRETS_KEY', 'metrics-test-key');
  vi.stubEnv('GOOGLE_CLIENT_ID', 'cid');
  vi.stubEnv('GOOGLE_CLIENT_SECRET', 'csecret');
  replica = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: 'wiredTiger', ip: '127.0.0.1' } });
  await mongoose.connect(replica.getUri('nucleas_metrics_test'));
  await Promise.all([MetricSnapshot.syncIndexes(), MetricSiteSnapshot.syncIndexes(), MetricSyncState.syncIndexes(), IntegrationConnection.syncIndexes()]);
}, 120_000);

afterAll(async () => {
  vi.unstubAllEnvs();
  await mongoose.disconnect();
  await replica?.stop();
});

async function connect(provider: string, secretProvider: string, credential: string) {
  const secret = await IntegrationSecret.create({ organizationId: orgId, provider: secretProvider, sealed: sealSecret(`integration:${secretProvider}`, credential) });
  await IntegrationConnection.create({ organizationId: orgId, companyId, provider, scope: 'company', status: 'connected', source: 'manual', secretId: secret._id });
}

function json(body: unknown) {
  return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
}

/** GA4 returns sessions = day-of-month for each requested day; Stripe returns one $50 charge on 09-26. */
function fakeProviders(requestedDays: number[] = []) {
  return vi.fn(async (url: string, init?: RequestInit) => {
    if (url.includes('oauth2.googleapis.com/token')) return json({ access_token: 'at' });
    if (url.includes(':runReport')) {
      const body = JSON.parse(String(init?.body));
      if (body.dimensions.length !== 1 || body.dimensions[0].name !== 'date') return json({ rows: [] });
      const { startDate, endDate } = body.dateRanges[0];
      const start = new Date(`${startDate}T00:00:00Z`);
      const end = new Date(`${endDate}T00:00:00Z`);
      requestedDays.push(Math.round((end.getTime() - start.getTime()) / 86_400_000) + 1);
      const rows = [];
      for (const d = new Date(start); d <= end; d.setUTCDate(d.getUTCDate() + 1)) {
        const iso = d.toISOString().slice(0, 10);
        rows.push({ dimensionValues: [{ value: iso.replaceAll('-', '') }], metricValues: [{ value: String(d.getUTCDate()) }, { value: '1' }, { value: '1' }, { value: '2' }] });
      }
      return json({ rows });
    }
    if (url.startsWith('https://api.stripe.com/v1/charges')) {
      return json({ data: [{ id: 'ch1', amount: 5000, amount_refunded: 0, currency: 'usd', paid: true, status: 'succeeded', created: Date.parse('2026-09-26T10:00:00Z') / 1000 }], has_more: false });
    }
    if (url.startsWith('https://api.stripe.com/v1/')) return json({ data: [], has_more: false });
    return json({});
  });
}

beforeEach(async () => {
  await Promise.all([
    Client.deleteMany({}), Project.deleteMany({}), IntegrationConnection.deleteMany({}), IntegrationSecret.deleteMany({}),
    ExternalResource.deleteMany({}), CapabilityInvocation.deleteMany({}), MetricSnapshot.deleteMany({}), MetricSiteSnapshot.deleteMany({}), MetricSyncState.deleteMany({}),
  ]);
  const hub = await Project.create({ name: 'Frugal Gambler', projectType: 'internal', category: 'website', status: 'launched', color: '#111', userId: new Types.ObjectId() });
  const company = await Client.create({ organizationId: orgId, name: 'Frugal Gambler', color: '#111', relationship: 'owned', domain: 'frugalgambler.club', hubProjectId: hub._id });
  companyId = company._id as Types.ObjectId;
  await connect('ga4', 'google', 'refresh');
  await ExternalResource.create({ organizationId: orgId, companyId, provider: 'ga4', resourceType: 'property', externalId: '469087296', canonicalType: 'Company', canonicalId: companyId });
  await connect('stripe', 'stripe', 'rk_live_x');
});

describe('metric sync', () => {
  it('keeps Hearth cents exact and excludes later observations from a custom historical range', async () => {
    await MetricSnapshot.create([
      { organizationId: orgId, companyId, metricKey: 'adx_revenue', date: '2026-09-20', value: 34737, breakdown: { USD: 34737 } },
      { organizationId: orgId, companyId, metricKey: 'adx_revenue', date: '2026-09-21', value: 999999, breakdown: { EUR: 999999 } },
    ]);
    const report = await getCompanyMetrics(admin, String(companyId), { periodDays: 7, through: '2026-09-20', now: NOW });
    const adx = report?.metrics.find(m => m.key === 'adx_revenue');
    expect(adx?.current).toBe(34737); expect(adx?.currency).toBe('USD'); expect(adx?.warning).toBeUndefined();
    expect(adx?.coverage?.end).toBe('2026-09-20'); expect(adx?.coverage?.observed).toBe(1); expect(adx?.change).toBeNull();
  });
  it('backfills 90 days on first run, then refreshes 3, and writes zero days explicitly', async () => {
    const requested: number[] = [];
    const first = await runCompanySync({ _id: companyId, organizationId: orgId }, { now: NOW, fetchImpl: fakeProviders(requested) });
    expect(first.status).toBe('synced');
    expect(requested).toEqual([90]);
    expect(await MetricSnapshot.countDocuments({ companyId, metricKey: 'sessions' })).toBe(90);

    const revenueDays = await MetricSnapshot.find({ companyId, metricKey: 'revenue_net' }).lean();
    expect(revenueDays).toHaveLength(90);
    expect(revenueDays.find((r) => r.date === '2026-09-26')?.value).toBe(5000);
    expect(revenueDays.filter((r) => r.value === 0)).toHaveLength(89);

    const later = new Date(NOW.getTime() + 60 * 60 * 1000);
    await runCompanySync({ _id: companyId, organizationId: orgId }, { now: later, fetchImpl: fakeProviders(requested) });
    expect(requested).toEqual([90, 3]);
    expect(await MetricSnapshot.countDocuments({ companyId, metricKey: 'sessions' })).toBe(90);
  });

  it('never runs overlapping syncs for one company and respects the hourly interval', async () => {
    await MetricSyncState.create({ organizationId: orgId, companyId, leaseUntil: new Date(NOW.getTime() + 60_000), leaseToken: 'other' });
    expect((await runCompanySync({ _id: companyId, organizationId: orgId }, { now: NOW, force: true, fetchImpl: fakeProviders() })).status).toBe('busy');

    await MetricSyncState.updateOne({ companyId }, { $unset: { leaseUntil: '', leaseToken: '' }, $set: { lastRunAt: new Date(NOW.getTime() - 10 * 60_000) } });
    expect((await runCompanySync({ _id: companyId, organizationId: orgId }, { now: NOW, fetchImpl: fakeProviders() })).status).toBe('not_due');
    expect((await runCompanySync({ _id: companyId, organizationId: orgId }, { now: NOW, force: true, fetchImpl: fakeProviders() })).status).toBe('synced');
  });

  it('defers the sources it has no time left to start, naming them, instead of being cut off', async () => {
    let reads = 0;
    // The clock jumps past the budget after the first source has started.
    const clock = () => (reads++ < 2 ? 0 : 1_000_000);
    const result = await syncCompanyMetrics(orgId, companyId, { days: 3, now: NOW, fetchImpl: fakeProviders(), clock });
    expect(result.results).toEqual([
      expect.objectContaining({ capabilityId: 'analytics.traffic.read', title: 'Website traffic', status: 'succeeded' }),
      { capabilityId: 'payments.revenue.read', title: 'Revenue', status: 'deferred', error: 'Revenue did not start: this sync ran out of time. It runs on the next sync.' },
    ]);
    expect(await MetricSnapshot.countDocuments({ companyId, metricKey: 'revenue_net' })).toBe(0);
  });

  it('cron processes due companies and leaves receipts marked as scheduled', async () => {
    const summary = await processMetricSync({ now: NOW, fetchImpl: fakeProviders() });
    expect(summary).toMatchObject({ synced: 1, failed: 0 });
    const receipts = await CapabilityInvocation.find({ companyId }).lean();
    expect(receipts.length).toBeGreaterThan(0);
    expect(receipts.every((r) => r.requestedBySystem === 'metrics-sync')).toBe(true);
  });
});

describe('metric queries', () => {
  it('computes last-7 vs previous-7 and reports notable changes', async () => {
    await runCompanySync({ _id: companyId, organizationId: orgId }, { now: NOW, fetchImpl: fakeProviders() });
    const view = await getCompanyMetrics(admin, String(companyId), { now: NOW });
    const sessions = view!.metrics.find((m) => m.key === 'sessions')!;
    const dates = windowDates('analytics.traffic.read', 28, NOW);
    const expected = (ds: string[]) => ds.reduce((s, d) => s + Number(d.slice(8, 10)), 0);
    expect(sessions.current).toBe(expected(dates.slice(-7)));
    expect(sessions.previous).toBe(expected(dates.slice(-14, -7)));
    expect(view!.metrics.map((m) => m.key)).not.toContain('cash_available');
  });

  it('whatChanged ignores small baselines and ranks the biggest moves first', () => {
    const v = (key: string, current: number, previous: number): MetricView => ({
      key, label: key, unit: 'count', kind: 'daily', series: [], current, previous, change: (current - previous) / previous, lastDay: null,
    });
    const lines = whatChanged([v('Sessions', 200, 100), v('Leads', 4, 2), v('Clicks', 90, 100), v('Views', 50, 100)]);
    expect(lines).toEqual([
      'Sessions up 100% (200 vs 100, last 7 days vs the 7 before)',
      'Views down 50% (50 vs 100, last 7 days vs the 7 before)',
    ]);
  });

  it('today overview lists companies with data and totals across them', async () => {
    await runCompanySync({ _id: companyId, organizationId: orgId }, { now: NOW, fetchImpl: fakeProviders() });
    const today = await getTodayOverview(admin, { now: NOW, preview: true });
    expect(today.rows).toHaveLength(1);
    expect(today.rows[0]).toMatchObject({ name: 'Frugal Gambler', metrics: { revenue_total: { current: 5000, unit: 'money' } } });
    expect(today.totals.revenue_total).toBe(5000);
    expect(today.rows[0].preview).toContainEqual(expect.objectContaining({ key: 'revenue_total', currency: 'USD', current: 5000 }));
    expect(today.rows[0].preview?.some(m => m.key === 'cash_available')).toBe(false);
  });
});

describe('fetch window = write window', () => {
  it('Search Console refresh never zeroes a day it did not fetch', async () => {
    await connect('gsc', 'google', 'refresh');
    await ExternalResource.create({ organizationId: orgId, companyId, provider: 'gsc', resourceType: 'site', externalId: 'sc-domain:frugalgambler.club', canonicalType: 'Company', canonicalId: companyId });
    const ranges: { startDate: string; endDate: string }[] = [];
    const base = fakeProviders();
    const f = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.includes('searchAnalytics/query')) {
        const body = JSON.parse(String(init?.body));
        if (body.dimensions?.[0] === 'date') {
          ranges.push({ startDate: body.startDate, endDate: body.endDate });
          const rows = windowDates('search.performance.read', 3, NOW)
            .filter((d) => d >= body.startDate && d <= body.endDate)
            .map((d) => ({ keys: body.dimensions.includes('page') ? [d, 'https://www.frugalgambler.club/article'] : [d], clicks: 7, impressions: 70, ctr: 0.1, position: 5 }));
          return json({ rows });
        }
        return json({ rows: [] });
      }
      return base(url, init);
    });
    await MetricSyncState.create({ organizationId: orgId, companyId, backfilledCapabilities: ['search.performance.read', 'analytics.traffic.read', 'payments.revenue.read'], backfilledSiteCapabilities: ['search.performance.read', 'analytics.traffic.read'] });
    await runCompanySync({ _id: companyId, organizationId: orgId }, { now: NOW, force: true, fetchImpl: f });

    const expected = windowDates('search.performance.read', 3, NOW);
    expect(ranges[0]).toEqual({ startDate: expected[0], endDate: expected[2] });
    const clicks = await MetricSnapshot.find({ companyId, metricKey: 'search_clicks' }).sort({ date: 1 }).lean();
    expect(clicks.map((c) => [c.date, c.value])).toEqual(expected.map((d) => [d, 7]));
    const siteClicks = await MetricSiteSnapshot.find({ companyId, site: 'frugalgambler.club', metricKey: 'search_clicks' }).sort({ date: 1 }).lean();
    expect(siteClicks.map(c => [c.date, c.value])).toEqual(expected.map(d => [d, 7]));
  });
});

describe('total revenue', () => {
  it('sums payment and ad revenue and reports each change once', async () => {
    const { withTotalRevenue } = await import('./query');
    const mk = (key: string, current: number, previous: number): MetricView => ({
      key, label: key, currency: 'USD', unit: 'money', kind: 'daily', series: [{ date: '2026-09-27', value: current }], current, previous, change: (current - previous) / previous, lastDay: null,
    });
    const both = withTotalRevenue([mk('revenue_net', 20_000, 10_000), mk('ad_revenue', 10_000, 10_000)]);
    expect(both[0]).toMatchObject({ key: 'revenue_total', label: 'Revenue (all sources)', current: 30_000, previous: 20_000, change: 0.5 });

    const withAdx = withTotalRevenue([mk('ad_revenue', 10_000, 5_000), mk('adx_revenue', 5_000, 5_000)]);
    expect(withAdx[0]).toMatchObject({ key: 'revenue_total', current: 15_000, previous: 10_000 });
    const single = withTotalRevenue([mk('ad_revenue', 20_000, 10_000)]);
    expect(single[0]).toMatchObject({ key: 'revenue_total', label: 'Revenue', current: 20_000 });
    expect(whatChanged(single)).toHaveLength(1);
  });
});

/** Like fakeProviders, but GA4 also answers the per-website report: www. and bare domain split the traffic, plus a stranger's host. */
function fakeSiteProviders() {
  const base = fakeProviders();
  return vi.fn(async (url: string, init?: RequestInit) => {
    if (url.includes(':runReport')) {
      const body = JSON.parse(String(init?.body));
      if (body.dimensions.length === 2 && body.dimensions[1].name === 'hostName') {
        const { startDate, endDate } = body.dateRanges[0];
        const rows = [];
        for (const d = new Date(`${startDate}T00:00:00Z`); d <= new Date(`${endDate}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + 1)) {
          const day = d.toISOString().slice(0, 10).replaceAll('-', '');
          rows.push(
            { dimensionValues: [{ value: day }, { value: 'www.frugalgambler.club' }], metricValues: [{ value: '3' }, { value: '1' }, { value: '1' }, { value: '1' }] },
            { dimensionValues: [{ value: day }, { value: 'frugalgambler.club' }], metricValues: [{ value: '2' }, { value: '1' }, { value: '1' }, { value: '1' }] },
            { dimensionValues: [{ value: day }, { value: 'casinoreviews.example' }], metricValues: [{ value: '9' }, { value: '9' }, { value: '9' }, { value: '9' }] },
          );
        }
        return json({ rows });
      }
    }
    return base(url, init);
  });
}

describe('per-website numbers', () => {
  it('stores isolated website rows for a single-site company while keeping its dashboard unchanged', async () => {
    await runCompanySync({ _id: companyId, organizationId: orgId }, { now: NOW, fetchImpl: fakeSiteProviders() });
    const rows = await MetricSiteSnapshot.find({ companyId, metricKey: 'sessions' }).lean();
    expect(rows).toHaveLength(90);
    expect(rows.every(row => row.site === 'frugalgambler.club' && row.value === 5)).toBe(true);
    expect(await MetricSiteSnapshot.countDocuments({ companyId, site: 'casinoreviews.example' })).toBe(0);
    const view = await getCompanyMetrics(admin, String(companyId), { now: NOW, site: 'frugalgambler.club' });
    expect(view).toMatchObject({ sites: [], site: null });
  });

  it('backfills website history for an already-synced company, then resumes incremental refresh', async () => {
    await runCompanySync({ _id: companyId, organizationId: orgId }, { now: NOW, fetchImpl: fakeSiteProviders() });
    await MetricSiteSnapshot.deleteMany({ companyId });
    await MetricSyncState.updateOne({ companyId }, { $unset: { backfilledSiteCapabilities: '' } });
    const later = new Date(NOW.getTime() + 2 * 60 * 60 * 1000);
    await runCompanySync({ _id: companyId, organizationId: orgId }, { now: later, fetchImpl: fakeSiteProviders() });
    expect(await MetricSiteSnapshot.countDocuments({ companyId, metricKey: 'sessions' })).toBe(90);
    expect((await MetricSyncState.findOne({ companyId }).lean())?.backfilledSiteCapabilities).toContain('analytics.traffic.read');
    const incremental = fakeSiteProviders();
    await runCompanySync({ _id: companyId, organizationId: orgId }, { now: new Date(later.getTime() + 2 * 60 * 60 * 1000), fetchImpl: incremental });
    const reports = incremental.mock.calls.filter(([url]) => url.includes(':runReport')).map(([, init]) => JSON.parse(String(init?.body)));
    expect(reports.length).toBeGreaterThan(0);
    for (const report of reports) expect((Date.parse(report.dateRanges[0].endDate) - Date.parse(report.dateRanges[0].startDate)) / 86400000).toBe(2);
  });

  it('splits by website without touching company totals, merging www. and leaving uncovered sites empty', async () => {
    await Client.updateOne({ _id: companyId }, { $set: { websites: ['www.dealsblog.example', 'https://www.frugalgambler.club'] } });
    await IntegrationConnection.updateOne({ companyId, provider: 'stripe' }, { $set: { sites: ['frugalgambler.club'] } });
    await runCompanySync({ _id: companyId, organizationId: orgId }, { now: NOW, fetchImpl: fakeSiteProviders() });

    // Company totals are exactly what the unsplit report said; nothing is added from the per-site rows.
    const dates = windowDates('analytics.traffic.read', 90, NOW);
    const totals = await MetricSnapshot.find({ companyId, metricKey: 'sessions' }).lean();
    expect(totals).toHaveLength(90);
    expect(totals.reduce((sum, r) => sum + r.value, 0)).toBe(dates.reduce((sum, d) => sum + Number(d.slice(8, 10)), 0));

    // www. and the bare domain are one site; the stranger's host is dropped; the blog has no source so no rows.
    const sessions = await MetricSiteSnapshot.find({ companyId, metricKey: 'sessions' }).lean();
    expect(new Set(sessions.map((r) => r.site))).toEqual(new Set(['frugalgambler.club']));
    expect(sessions).toHaveLength(90);
    expect(sessions.every((r) => r.value === 5)).toBe(true);
    expect(await MetricSiteSnapshot.countDocuments({ companyId, site: 'dealsblog.example' })).toBe(0);

    // Stripe is assigned to the main site, so its revenue shows there.
    const revenue = await MetricSiteSnapshot.find({ companyId, site: 'frugalgambler.club', metricKey: 'revenue_net' }).lean();
    expect(revenue.find((r) => r.date === '2026-09-26')?.value).toBe(5000);

    const all = await getCompanyMetrics(admin, String(companyId), { now: NOW });
    expect(all).toMatchObject({ site: null, sites: ['frugalgambler.club', 'dealsblog.example'] });
    const one = await getCompanyMetrics(admin, String(companyId), { now: NOW, site: 'WWW.FrugalGambler.club' });
    expect(one!.site).toBe('frugalgambler.club');
    expect(one!.metrics.find((m) => m.key === 'sessions')!.current).toBe(35);
    expect(one!.metrics.map((m) => m.key)).toContain('revenue_net');
    const blog = await getCompanyMetrics(admin, String(companyId), { now: NOW, site: 'dealsblog.example' });
    expect(blog!.metrics.find((m) => m.key === 'sessions')).toBeUndefined();
    expect(blog!.companyWideOnly.length).toBeGreaterThan(0);
  });

  it('fills the history of a newly added website on the next sync instead of starting from today', async () => {
    await runCompanySync({ _id: companyId, organizationId: orgId }, { now: NOW, fetchImpl: fakeSiteProviders() });
    await Client.updateOne({ _id: companyId }, { $set: { websites: ['dealsblog.example'] } });
    await refetchSiteHistory(orgId, companyId);
    const later = new Date(NOW.getTime() + 2 * 60 * 60 * 1000);
    await runCompanySync({ _id: companyId, organizationId: orgId }, { now: later, fetchImpl: fakeSiteProviders() });
    expect(await MetricSiteSnapshot.countDocuments({ companyId, site: 'frugalgambler.club', metricKey: 'sessions' })).toBe(90);
    expect(await MetricSnapshot.countDocuments({ companyId, metricKey: 'sessions' })).toBe(90);
  });
});

it('syncs GAM AdSense daily for selected websites, detects channels independently and never fills an unselected site', async () => {
 await Client.updateOne({_id:companyId},{$set:{domain:'boardingschoolreview.com',websites:['privateschoolreview.com','unselected.example']}});
 await connect('admanager','google','refresh');
 await IntegrationConnection.updateOne({companyId,provider:'admanager'},{$set:{sites:['boardingschoolreview.com','privateschoolreview.com']}});
 await ExternalResource.create({organizationId:orgId,companyId,provider:'admanager',resourceType:'network',externalId:'networks/1@'+companyId,canonicalType:'Company',canonicalId:companyId});
 const definitions=new Map<string,{metrics:string[]}>();
 let sequence=0;
 const base=fakeProviders();
 const fetcher=vi.fn(async (url:string,init?:RequestInit)=>{
   if(!url.includes('admanager.googleapis.com'))return base(url,init);
   if(url.endsWith('/networks/1'))return json({currencyCode:'USD',timeZone:'America/New_York'});
   if(url.endsWith('/reports')){
     const report=JSON.parse(String(init?.body)).reportDefinition;
     if(!['ADSENSE_REVENUE','AD_EXCHANGE_REVENUE'].includes(report.metrics[0]))return new Response('{}',{status:400});
     const id=String(++sequence);definitions.set(id,report);return json({name:'networks/1/reports/'+id});
   }
   if(url.endsWith(':run'))return json({name:'networks/1/operations/'+url.split('/reports/')[1].replace(':run','')});
   if(url.includes('/operations/'))return json({done:true,response:{reportResult:'networks/1/reports/'+url.split('/operations/')[1]+'/results/1'}});
   if(url.includes('fetchRows')){
     const report=definitions.get(url.split('/reports/')[1].split('/')[0])!;
     return json({rows:report.metrics[0]==='ADSENSE_REVENUE'?['boardingschoolreview.com','privateschoolreview.com'].map((site,i)=>({
       dimensionValues:[{stringValue:'2026-09-27'},{stringValue:site}],
       metricValueGroups:[{primaryValues:[{intValue:String((i+1)*1230000)},{intValue:'120'},{intValue:'3'}]}],
     })):[]});
   }
   return new Response('{}',{status:400});
 });
 const result=await syncCompanyMetrics(orgId,companyId,{days:3,now:NOW,fetchImpl:fetcher});
 expect(result.results.find(r=>r.capabilityId==='ads.gam.adsense.revenue.read')?.status).toBe('succeeded');
 const row=await MetricSnapshot.findOne({companyId,metricKey:'gam_adsense_revenue',date:'2026-09-27'}).lean();
 expect(row).toMatchObject({value:369,breakdown:{usd:369}});
 expect(await MetricSiteSnapshot.findOne({companyId,site:'privateschoolreview.com',metricKey:'gam_adsense_revenue',date:'2026-09-27'}).lean()).toMatchObject({value:246});
 expect(await MetricSiteSnapshot.countDocuments({companyId,site:'unselected.example',metricKey:'gam_adsense_revenue'})).toBe(0);
 expect(await MetricSiteSnapshot.findOne({companyId,site:'privateschoolreview.com',metricKey:'adx_revenue',date:'2026-09-27'}).lean()).toMatchObject({value:0,breakdown:{usd:0}});
 const connection=await IntegrationConnection.findOne({companyId,provider:'admanager'}).lean();
 expect(connection?.gamDemand).toMatchObject({adsense:{status:'observed',observedSites:['boardingschoolreview.com','privateschoolreview.com']},adx:{status:'no_activity'}});
 const report=await getCompanyMetrics(admin,String(companyId),{periodDays:7,now:NOW,site:'privateschoolreview.com'});
 expect(report?.metrics.find(m=>m.key==='gam_adsense_revenue')).toMatchObject({current:246,currency:'USD'});
 await MetricSyncState.updateOne({companyId},{$set:{organizationId:orgId,backfilledCapabilities:['ads.adx.revenue.read','ads.gam.adsense.revenue.read']}},{upsert:true});
 const manual=await runCompanySync({_id:companyId,organizationId:orgId},{force:true,recheckGam:true,now:NOW,fetchImpl:fetcher});
 expect(manual.status).toBe('synced');
 const observed=await IntegrationConnection.findOne({companyId,provider:'admanager'}).lean();
 const detection=observed?.gamDemand as {adsense:{startDate:string;endDate:string};adx:{startDate:string;endDate:string}};
 for(const channel of [detection.adsense,detection.adx]) {
   expect((Date.parse(channel.endDate)-Date.parse(channel.startDate))/86400000).toBe(89);
 }

});
it('does not sum overlapping direct and GAM AdSense sources into a misleading revenue total', async () => {
 const {withTotalRevenue}=await import('./query');
 const mk=(key:string):MetricView=>({key,label:key,unit:'money',kind:'daily',currency:'USD',series:[],current:100,previous:null,change:null,lastDay:null});
 expect(withTotalRevenue([mk('gam_adsense_revenue'),mk('adx_revenue')])[0]).toMatchObject({key:'revenue_total',current:200});
 const overlapping=withTotalRevenue([mk('ad_revenue'),mk('gam_adsense_revenue'),mk('adx_revenue')]);
 expect(overlapping.some(m=>m.key==='revenue_total')).toBe(false);
 expect(overlapping.find(m=>m.key==='gam_adsense_revenue')?.note).toContain('double-counting');
 expect(overlapping.find(m=>m.key==='gam_adsense_revenue')?.warning).toBeUndefined();
});
