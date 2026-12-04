import { afterEach, describe, expect, it, vi } from 'vitest';
import { Types } from 'mongoose';
import { adsenseInventoryDefinition, adsenseInventoryRows, admanagerAdsenseRevenue, adUnitSite, admanagerPrebidRevenue, admanagerRevenue, adxReportDefinition, chunkRange, exchangeName, headerBiddingSource, implausibleCpm, listAdManagerSites, parseAdxRows, parseAdxSiteRows, parsePrebidRows, prebidReportDefinition, summarizePrebid, type AdxRow } from './admanager';
import { PrebidDaily } from '@/lib/models/PrebidDaily';
import { ExternalResource } from '@/lib/models/Integration';
import type { CapabilityRunContext } from '../types';
import { readReportWindows, ReportSizeError } from './admanager';

vi.mock('@/lib/models/Integration', () => ({ ExternalResource: { updateOne: vi.fn(async () => ({})), findOneAndUpdate: vi.fn() } }));
vi.mock('@/lib/models/PrebidDaily', () => ({ PrebidDaily: { deleteMany: vi.fn(async () => ({})), insertMany: vi.fn(async () => []) } }));
const range = { startDate: '2026-11-01', endDate: '2026-11-02' };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const row = (site = 'playbound.club', micros = '1230000'): AdxRow => ({
  dimensionValues: [{ stringValue: '2026-11-01' }, { stringValue: site }],
  metricValueGroups: [{ primaryValues: [{ intValue: micros }, { intValue: '120' }, { intValue: '3' }] }],
});
afterEach(() => { vi.unstubAllEnvs(); vi.clearAllMocks(); vi.useRealTimers(); });

describe('adaptive report windows', () => {
  it('preserves every individual day exactly once when dense reports split repeatedly', async () => {
    const read = vi.fn(async (window: { startDate: string; endDate: string }) => {
      if (window.startDate !== window.endDate) throw new ReportSizeError();
      return [{ date: window.startDate, revenue: 123 }];
    });
    const rows = await readReportWindows({ startDate: '2026-11-29', endDate: '2026-12-03' }, read);
    expect(rows.map(r => r.date)).toEqual(['2026-11-29', '2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03']);
    expect(rows.reduce((n, r) => n + r.revenue, 0)).toBe(615);
  });
  it('does not return partial data if a later window fails', async () => {
    const read = vi.fn(async (window: { startDate: string; endDate: string }) => {
      if (window.startDate !== window.endDate) throw new ReportSizeError();
      if (window.startDate === range.endDate) throw Error('Provider unavailable');
      return [{ date: window.startDate }];
    });
    await expect(readReportWindows(range, read)).rejects.toThrow('Provider unavailable');
    expect(read).toHaveBeenCalledTimes(3);
  });
  it('stops at one day and does not recursively retry unrelated errors', async () => {
    const oversized = vi.fn(async () => { throw new ReportSizeError(); });
    await expect(readReportWindows({ startDate: range.startDate, endDate: range.startDate }, oversized)).rejects.toThrow('single-day');
    expect(oversized).toHaveBeenCalledOnce();
    const failed = vi.fn(async () => { throw Error('pagination did not advance'); });
    await expect(readReportWindows(range, failed)).rejects.toThrow('pagination did not advance');
    expect(failed).toHaveBeenCalledOnce();
  });
});

describe('Ad Manager reporting', () => {
  it('filters explicitly to the site and requests only AdX metrics', () => {
    expect(adxReportDefinition('playbound.club', range, 'usd')).toMatchObject({
      dimensions: ['DATE', 'SITE'], metrics: ['AD_EXCHANGE_REVENUE', 'AD_EXCHANGE_IMPRESSIONS', 'AD_EXCHANGE_CLICKS'],
      filters: [{ fieldFilter: { field: { dimension: 'SITE' }, operation: 'IN', values: [{ stringValue: 'playbound.club' }, { stringValue: 'www.playbound.club' }] } }],
      dateRange: { fixed: { startDate: { year: 2026, month: 11, day: 1 }, endDate: { year: 2026, month: 11, day: 2 } } },
    });
  });
  it('covers every company website in one report and splits the numbers by website', () => {
    const sites = ['boardingschoolreview.com', 'privateschoolreview.com'];
    expect(adxReportDefinition(sites, range, 'usd').filters[0].fieldFilter.values).toEqual([
      { stringValue: 'boardingschoolreview.com' }, { stringValue: 'www.boardingschoolreview.com' },
      { stringValue: 'privateschoolreview.com' }, { stringValue: 'www.privateschoolreview.com' },
    ]);
    const rows = [row('www.boardingschoolreview.com', '1000000'), row('boardingschoolreview.com', '500000'), row('privateschoolreview.com', '2000000')];
    expect(parseAdxRows(rows, sites, range)).toEqual([{ date: '2026-11-01', earnings: 350, impressions: 360, clicks: 9 }]);
    expect(parseAdxSiteRows(rows, sites, range)).toEqual([
      { date: '2026-11-01', site: 'boardingschoolreview.com', earnings: 150, impressions: 240, clicks: 6 },
      { date: '2026-11-01', site: 'privateschoolreview.com', earnings: 200, impressions: 120, clicks: 3 },
    ]);
    // A site that is not the company's is still refused.
    expect(() => parseAdxSiteRows([row('someoneelse.com')], sites, range)).toThrow('outside');
  });
  it('aggregates same-day rows before rounding micros to hundredths', () => {
    expect(parseAdxRows([row('playbound.club', '1234500'), row('www.playbound.club', '5000')], 'playbound.club', range))
      .toEqual([{ date: '2026-11-01', earnings: 124, impressions: 240, clicks: 6 }]);
  });
  describe('the money format in report rows', () => {
    const withValues = (revenue: unknown, impressions: unknown = { intValue: '1000' }, clicks: unknown = { intValue: '3' }) => ({
      dimensionValues: [{ stringValue: '2026-11-01' }, { stringValue: 'playbound.club' }],
      metricValueGroups: [{ primaryValues: [revenue, impressions, clicks] }],
    }) as AdxRow;
    it('reads a decimal as currency units and an integer as micros, to the same amount', () => {
      const expected = [{ date: '2026-11-01', earnings: 1234, impressions: 1000, clicks: 3 }];
      expect(parseAdxRows([withValues({ doubleValue: 12.34 })], 'playbound.club', range)).toEqual(expected);
      expect(parseAdxRows([withValues({ intValue: '12340000' })], 'playbound.club', range)).toEqual(expected);
    });
    it('adds decimal amounts without losing cents across rows', () => {
      const rows = [withValues({ doubleValue: 0.1 }), withValues({ doubleValue: 0.2 })];
      expect(parseAdxRows(rows, 'playbound.club', range)[0]).toMatchObject({ earnings: 30, impressions: 2000 });
    });
    it('accepts counts sent as whole doubles, and a day with impressions but no revenue', () => {
      expect(parseAdxRows([withValues({ doubleValue: 0 }, { doubleValue: 500 }, { doubleValue: 0 })], 'playbound.club', range)).toEqual([{ date: '2026-11-01', earnings: 0, impressions: 500, clicks: 0 }]);
    });
    it('refuses revenue off by a factor of a million in either direction, instead of recording it', () => {
      expect(() => parseAdxRows([withValues({ doubleValue: 12340000 })], 'playbound.club', range)).toThrow('does not fit its impressions');
      expect(() => parseAdxRows([withValues({ intValue: '12' }, { intValue: '500000' })], 'playbound.club', range)).toThrow('does not fit its impressions');
      expect(implausibleCpm(50_000_000, 10)).toBe(false);
    });
    it('names the metric and the field Google sent, never the amount', () => {
      expect(() => parseAdxRows([withValues({ stringValue: '12.34' })], 'playbound.club', range)).toThrow('AD_EXCHANGE_REVENUE (stringValue)');
      expect(() => parseAdxRows([withValues({})], 'playbound.club', range)).toThrow('AD_EXCHANGE_REVENUE (no value)');
      expect(() => parseAdxRows([withValues({ intValue: '1' }, { doubleValue: 1.5 })], 'playbound.club', range)).toThrow('AD_EXCHANGE_IMPRESSIONS (doubleValue)');
      expect(() => parseAdxRows([withValues({ stringValue: 'secret-12.34' })], 'playbound.club', range)).not.toThrow('secret');
    });
  });
  it('rejects foreign sites, out-of-window dates, and missing values instead of recording zero', () => {
    expect(() => parseAdxRows([row('other.com')], 'playbound.club', range)).toThrow('outside');
    expect(() => parseAdxRows([row()], 'playbound.club', { startDate: '2026-11-02', endDate: '2026-11-03' })).toThrow('outside');
    expect(() => parseAdxRows([{ ...row(), metricValueGroups: [] }], 'playbound.club', range)).toThrow('comparison');
    expect(parseAdxRows([], 'playbound.club', range)).toEqual([]);
  });
  it('follows both network and site pagination', async () => {
    const fetcher = vi.fn(async (url: string) => {
      if (url.includes('/networks?')) return json(url.includes('pageToken') ? { networks: [{ name: 'networks/2' }] } : { networks: [{ name: 'networks/1' }], nextPageToken: 'next' });
      if (url.includes('networks/1/sites')) return json(url.includes('pageToken') ? { sites: [{ name: 'networks/1/sites/2', url: 'other.com' }] } : { sites: [{ name: 'networks/1/sites/1', url: 'https://www.Playbound.club/' }], nextPageToken: 'more' });
      return json({ sites: [] });
    });
    expect(await listAdManagerSites(fetcher, 'token')).toEqual([
      { name: 'networks/1/sites/1', domain: 'playbound.club', network: 'networks/1' },
      { name: 'networks/1/sites/2', domain: 'other.com', network: 'networks/1' },
    ]);
    expect(fetcher).toHaveBeenCalledTimes(5);
  });
  it('resumes a persisted operation, fetches every result page, and releases its lease', async () => {
    vi.stubEnv('GOOGLE_CLIENT_ID', 'test'); vi.stubEnv('GOOGLE_CLIENT_SECRET', 'test');
    vi.mocked(ExternalResource.findOneAndUpdate).mockReturnValue({ lean: async () => ({ metadata: { report: 'networks/1/reports/2', operation: 'networks/1/operations/reports/runs/3' } }) } as never);
    const fetcher = vi.fn(async (url: string) => {
      if (url.includes('oauth2')) return json({ access_token: 'test' });
      if (url.endsWith('/sites/1')) return json({ url: 'playbound.club' });
      if (url.endsWith('/networks/1')) return json({ currencyCode: 'USD', timeZone: 'America/Chicago' });
      if (url.includes('/operations/')) return json({ done: true, response: { reportResult: 'networks/1/reports/2/results/3' } });
      if (url.includes('fetchRows')) return json(url.includes('pageToken') ? { rows: [row()] } : { rows: [row()], nextPageToken: 'next' });
      throw new Error('Unexpected request ' + url);
    });
    const ctx = { organizationId: new Types.ObjectId(), companyId: new Types.ObjectId(), now: new Date(), fetch: fetcher,
      access: { connectionId: new Types.ObjectId(), credential: 'refresh', resource: { externalId: 'networks/1/sites/1', label: 'playbound.club' } },
    } as unknown as CapabilityRunContext;
    expect(await admanagerRevenue(ctx, range)).toMatchObject({ totalEarnings: 246, impressions: 240, clicks: 6, currency: 'usd', timeZone: 'America/Chicago' });
    expect(fetcher.mock.calls.some(([url]) => url.endsWith(':run'))).toBe(false);
    expect(ExternalResource.updateOne).toHaveBeenLastCalledWith(expect.objectContaining({ organizationId: ctx.organizationId, companyId: ctx.companyId }), { $unset: { 'metadata.leaseUntil': '', 'metadata.leaseToken': '' } });
  });
  it('creates one report over the websites ticked for the chosen network', async () => {
    vi.stubEnv('GOOGLE_CLIENT_ID', 'test'); vi.stubEnv('GOOGLE_CLIENT_SECRET', 'test');
    vi.mocked(ExternalResource.findOneAndUpdate).mockReturnValue({ lean: async () => ({ metadata: {} }) } as never);
    let definition: { filters: { fieldFilter: { values: { stringValue: string }[] } }[] } | null = null;
    const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.includes('oauth2')) return json({ access_token: 'test' });
      if (url.endsWith('/sites/1')) return json({ url: 'playbound.club' });
      if (url.endsWith('/networks/1')) return json({ currencyCode: 'USD', timeZone: 'America/Chicago' });
      if (url.endsWith('/networks/1/reports')) {
        definition = JSON.parse(String(init?.body)).reportDefinition;
        return json({ name: 'networks/1/reports/9' });
      }
      if (url.endsWith(':run')) return json({ name: 'networks/1/operations/reports/runs/9' });
      if (url.includes('/operations/')) return json({ done: true, response: { reportResult: 'networks/1/reports/9/results/1' } });
      if (url.includes('fetchRows')) return json({ rows: [row('playbound.club'), row('www.playbound.games', '2460000')] });
      throw new Error('Unexpected request ' + url);
    });
    const companyId = new Types.ObjectId();
    // A chosen network, with the websites ticked for it.
    const ctx = { organizationId: new Types.ObjectId(), companyId, now: new Date(), fetch: fetcher,
      access: { connectionId: new Types.ObjectId(), credential: 'refresh', sites: ['playbound.club', 'www.PlayBound.games', 'not a site'], resource: { externalId: `networks/1@${companyId}`, label: 'Media Group LLC', resourceType: 'network' } },
    } as unknown as CapabilityRunContext;
    const out = await admanagerRevenue(ctx, range);
    expect(definition!.filters[0].fieldFilter.values.map((v) => v.stringValue)).toEqual(['playbound.club', 'www.playbound.club', 'playbound.games', 'www.playbound.games']);
    expect(out).toMatchObject({ domains: ['playbound.club', 'playbound.games'], totalEarnings: 369 });
    expect(out.siteDays?.map((d) => [d.site, d.earnings])).toEqual([['playbound.club', 123], ['playbound.games', 246]]);
    // The network is checked, never a single site.
    expect(fetcher.mock.calls.some(([url]) => url.includes('/sites/'))).toBe(false);
  });
  it('asks for websites when a network is chosen but none are ticked', async () => {
    const ctx = { organizationId: new Types.ObjectId(), companyId: new Types.ObjectId(), now: new Date(), fetch: vi.fn(),
      access: { connectionId: new Types.ObjectId(), credential: 'refresh', sites: [], resource: { externalId: `networks/1@${'a'.repeat(24)}`, label: 'Media Group LLC' } },
    } as unknown as CapabilityRunContext;
    await expect(admanagerRevenue(ctx, range)).rejects.toMatchObject({ code: 'needs_setup', message: expect.stringContaining('websites this Ad Manager network serves') });
  });
});

describe('Header bidding (Prebid and Amazon) reporting', () => {
  // DATE, AD_UNIT_NAME_TOP_LEVEL, ADVERTISER_NAME, ORDER_NAME, LINE_ITEM_COST_PER_UNIT, hb_bidder × impressions, revenue
  const hb = (order: string, bidder: string | null, rate: number, impressions: number, revenueMicros: number, advertiser = 'The Ad Shop Prebid', site = 'Boarding School Review', date = '20261101'): AdxRow => ({
    dimensionValues: [{ stringValue: date }, { stringValue: site }, { stringValue: advertiser }, { stringValue: order }, { intValue: String(rate * 1_000_000) }, ...(bidder === null ? [] : [{ stringValue: bidder }])],
    metricValueGroups: [{ primaryValues: [{ intValue: String(impressions) }, { intValue: String(revenueMicros) }] }],
  });
  const sites = ['boardingschoolreview.com', 'privateschoolreview.com'];
  it('tells Prebid, Amazon and everything else apart by advertiser and order', () => {
    expect(headerBiddingSource('The Ad Shop Prebid', 'TAS Prebid - All (High) - 0.01 to 4.50')).toBe('prebid');
    expect(headerBiddingSource('The Ad Shop Prebid', 'TAS Prebid Native - All (High) - 4.51 to 9.00')).toBe('prebid');
    expect(headerBiddingSource('Amazon', 'A9_UAM_ORDER_ALL_SIZES')).toBe('amazon');
    expect(headerBiddingSource('Amazon Advertising', 'Amazon Associates Affiliates')).toBeNull();
    expect(headerBiddingSource('Impact', 'Impact Affiliate Brands')).toBeNull();
    expect(headerBiddingSource('House', 'House Ads')).toBeNull();
  });
  it('keeps exchange names as reported and never invents one', () => {
    expect(exchangeName('gourmetads')).toBe('gourmetads');
    expect(exchangeName(' Rubicon ')).toBe('rubicon');
    expect(exchangeName('(not applicable)')).toBe('unknown');
    expect(exchangeName(undefined)).toBe('unknown');
  });
  it('reports the exchange key as a custom dimension next to the price point, only for header bidding orders', () => {
    const def = prebidReportDefinition(range, 'usd', '123');
    expect(def).toMatchObject({
      dimensions: ['DATE', 'AD_UNIT_NAME_TOP_LEVEL', 'ADVERTISER_NAME', 'ORDER_NAME', 'LINE_ITEM_COST_PER_UNIT', 'CUSTOM_DIMENSION_0_VALUE'],
      customDimensionKeyIds: ['123'], metrics: ['AD_SERVER_IMPRESSIONS', 'AD_SERVER_REVENUE_WITHOUT_CPD'], currencyCode: 'USD',
    });
    expect(def.filters).toHaveLength(1);
    expect(def.filters[0].fieldFilter).toMatchObject({ field: { dimension: 'ORDER_NAME' }, operation: 'CONTAINS' });
    const without = prebidReportDefinition(range, 'usd', null);
    expect(without.dimensions).not.toContain('CUSTOM_DIMENSION_0_VALUE');
    expect(without).not.toHaveProperty('customDimensionKeyIds');
  });
  it('splits rows by exchange, display or native and price point, and drops orders that are not header bidding', () => {
    const rows = parsePrebidRows([
      hb('TAS Prebid - All (High) - 0.01 to 4.50', 'gourmetads', 0.6, 1000, 600_000),
      hb('TAS Prebid - All (High) - 0.01 to 4.50', 'gourmetads', 0.6, 500, 300_000, undefined, 'boarding school review'),
      hb('TAS Prebid - All (High) - 0.01 to 4.50', 'gourmetads', 0.6, 700, 420_000, undefined, 'Public School Review'),
      hb('TAS Prebid Native - All (High) - 0.01 to 4.50', 'gourmetads', 0.6, 100, 60_000),
      hb('TAS Prebid - All (High) - 0.01 to 4.50', 'seedtag', 0.07, 2000, 140_000, undefined, 'Private School Review'),
      hb('A9_UAM_ORDER_ALL_SIZES', 'seedtag', 1.2, 10, 12_000, 'Amazon'),
      hb('Impact Affiliate Brands', 'sovrn', 0.01, 9000, 90_000, 'Impact'),
    ], sites, range, true);
    expect(rows.map((r) => [r.site, r.exchange, r.format, r.cpmMicros, r.impressions, r.revenueMicros])).toEqual([
      ['boardingschoolreview.com', 'amazon', 'display', 1_200_000, 10, 12_000],
      ['boardingschoolreview.com', 'gourmetads', 'display', 600_000, 1500, 900_000],
      ['boardingschoolreview.com', 'gourmetads', 'native', 600_000, 100, 60_000],
      ['privateschoolreview.com', 'seedtag', 'display', 70_000, 2000, 140_000],
    ]);
    expect(summarizePrebid(rows)).toEqual({
      days: [{ date: '2026-11-01', earnings: 111, impressions: 3610 }],
      siteDays: [
        { date: '2026-11-01', site: 'boardingschoolreview.com', earnings: 97, impressions: 1610 },
        { date: '2026-11-01', site: 'privateschoolreview.com', earnings: 14, impressions: 2000 },
      ],
    });
  });
  it('matches top-level ad units to the company websites', () => {
    expect(adUnitSite('Boarding School Review', sites)).toBe('boardingschoolreview.com');
    expect(adUnitSite('privateschoolreview.com', sites)).toBe('privateschoolreview.com');
    expect(adUnitSite('Public School Review', sites)).toBeNull();
    expect(adUnitSite('(not applicable)', sites)).toBeNull();
  });
  it('puts every row on the only website when no ad unit is named after it', () => {
    const rows = parsePrebidRows([hb('TAS Prebid', 'rubicon', 1, 1, 1000, undefined, 'Leaderboard')], ['playbound.club'], range, true);
    expect(rows[0].site).toBe('playbound.club');
    expect(parsePrebidRows([hb('TAS Prebid', 'rubicon', 1, 1, 1000, undefined, 'Leaderboard')], sites, range, true)).toEqual([]);
  });
  it('refuses rows for other days', () => {
    expect(() => parsePrebidRows([hb('TAS Prebid', 'rubicon', 1, 1, 1000, undefined, undefined, '20261105')], sites, range, true)).toThrow('outside');
  });
  it('labels every Prebid row "unknown" when the exchange key is not reportable', () => {
    expect(parsePrebidRows([hb('TAS Prebid', null, 1, 5, 5000)], sites, range, false)[0].exchange).toBe('unknown');
  });
  it('splits a long backfill into 30-day reports', () => {
    expect(chunkRange({ startDate: '2026-09-01', endDate: '2026-11-29' })).toEqual([
      { startDate: '2026-09-01', endDate: '2026-09-30' }, { startDate: '2026-10-01', endDate: '2026-10-30' }, { startDate: '2026-10-31', endDate: '2026-11-29' },
    ]);
    expect(chunkRange(range)).toEqual([range]);
  });
  it.each([false, true])('stores daily exchange detail, including automatic oversized-report splitting (%s)', async (oversized) => {
    vi.stubEnv('GOOGLE_CLIENT_ID', 'test'); vi.stubEnv('GOOGLE_CLIENT_SECRET', 'test');
    vi.mocked(ExternalResource.findOneAndUpdate).mockReturnValue({ lean: async () => ({ metadata: {} }) } as never);
    let definition: ReturnType<typeof prebidReportDefinition> | null = null;
    const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.includes('oauth2')) return json({ access_token: 'test' });
      if (url.endsWith('/networks/1')) return json({ currencyCode: 'USD', timeZone: 'America/New_York' });
      if (url.includes('/networks/1/customTargetingKeys')) return json({ customTargetingKeys: [
        { name: 'networks/1/customTargetingKeys/7', adTagName: 'hb_pb', reportableType: 'ON' },
        { name: 'networks/1/customTargetingKeys/8', adTagName: 'hb_bidder', reportableType: 'CUSTOM_DIMENSION', status: 'ACTIVE' },
      ] });
      if (url.endsWith('/networks/1/reports')) { definition = JSON.parse(String(init?.body)).reportDefinition; return json({ name: 'networks/1/reports/9' }); }
      if (url.endsWith(':run')) return json({ name: 'networks/1/operations/reports/runs/9' });
      if (url.includes('/operations/')) return json({ done: true, response: { reportResult: 'networks/1/reports/9/results/1' } });
      if (url.includes('fetchRows') && oversized && definition!.dateRange.fixed.startDate.day !== definition!.dateRange.fixed.endDate.day) return json({ totalRowCount: 150000, nextPageToken: 'must-not-download' });
      if (url.includes('fetchRows') && oversized && definition!.dateRange.fixed.startDate.day === 2) return json({ rows: [] });
      if (url.includes('fetchRows')) return json({ rows: [
        hb('TAS Prebid - All (High) - 0.01 to 4.50', 'gourmetads', 0.6, 1000, 600_000),
        hb('TAS Prebid Native - All (High) - 0.01 to 4.50', 'nativo', 0.85, 100, 85_000),
        hb('House Ads', 'sovrn', 0, 50, 0, 'House'),
      ] });
      throw new Error('Unexpected request ' + url);
    });
    const companyId = new Types.ObjectId();
    const ctx = { organizationId: new Types.ObjectId(), companyId, now: new Date(), fetch: fetcher,
      access: { connectionId: new Types.ObjectId(), credential: 'refresh', sites: ['boardingschoolreview.com'], resource: { externalId: `networks/1@${companyId}`, label: 'BSR', resourceType: 'network' } },
    } as unknown as CapabilityRunContext;
    const out = await admanagerPrebidRevenue(ctx, range);
    expect(definition!.customDimensionKeyIds).toEqual(['8']);
    expect(out).toMatchObject({ exchangeKey: true, totalEarnings: 69, impressions: 1100, currency: 'usd', days: [{ date: '2026-11-01', earnings: 69, impressions: 1100 }] });
    expect(out.exchanges).toEqual([
      { exchange: 'gourmetads', format: 'display', earnings: 60, impressions: 1000 },
      { exchange: 'nativo', format: 'native', earnings: 9, impressions: 100 },
    ]);
    expect(PrebidDaily.deleteMany).toHaveBeenCalledWith({ companyId, date: { $gte: range.startDate, $lte: range.endDate } });
    expect(vi.mocked(PrebidDaily.insertMany).mock.calls[0][0]).toHaveLength(2);
    if (oversized) {
      expect(fetcher.mock.calls.filter(([url]) => url.endsWith('/networks/1/reports'))).toHaveLength(3);
      expect(fetcher.mock.calls.some(([url]) => url.includes('must-not-download'))).toBe(false);
    }
  });
});


describe('AdSense inventory attribution', () => {
  it('uses dated inventory metrics without the unsupported site filter', () => {
    const definition = adsenseInventoryDefinition(range, 'USD');
    expect(definition.dimensions).toEqual(['DATE', 'AD_UNIT_NAME_TOP_LEVEL']);
    expect(definition.metrics).toEqual(['ADSENSE_REVENUE', 'ADSENSE_IMPRESSIONS', 'ADSENSE_CLICKS']);
    expect(definition).not.toHaveProperty('filters');
  });
  it('maps exact site inventory without including unrelated network revenue', () => {
    const rows = adsenseInventoryRows([row('Boarding School Review'), row('Private School Review'), row('Other Business')], ['boardingschoolreview.com','privateschoolreview.com']);
    expect(parseAdxSiteRows(rows, ['boardingschoolreview.com','privateschoolreview.com'], range).map(day => day.site)).toEqual(['boardingschoolreview.com','privateschoolreview.com']);
    expect(() => adsenseInventoryRows([row('Unassigned inventory')], ['boardingschoolreview.com'])).toThrow('could not be matched');
    expect(() => adsenseInventoryRows([row('PlayBound')], ['playbound.club','playbound.com'])).toThrow('more than one');
    expect(adsenseInventoryRows([], ['boardingschoolreview.com'])).toEqual([]);
  });
  it.each([false, true])('preserves daily revenue and only uses inventory when the site report is empty (site activity: %s)', async (siteActivity) => {
    vi.stubEnv('GOOGLE_CLIENT_ID','test'); vi.stubEnv('GOOGLE_CLIENT_SECRET','test');
    vi.mocked(ExternalResource.findOneAndUpdate).mockReturnValue({ lean: async () => ({ metadata: {} }) } as never);
    let inventory = false;
    const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.includes('oauth2')) return json({ access_token: 'test' });
      if (url.endsWith('/networks/1')) return json({ currencyCode:'USD',timeZone:'America/Chicago' });
      if (url.endsWith('/reports')) { inventory = JSON.parse(String(init?.body)).reportDefinition.dimensions.includes('AD_UNIT_NAME_TOP_LEVEL'); return json({ name:'networks/1/reports/9' }); }
      if (url.endsWith(':run')) return json({ name:'networks/1/operations/reports/runs/9' });
      if (url.includes('/operations/')) return json({ done:true,response:{reportResult:'networks/1/reports/9/results/1'} });
      if (url.includes('fetchRows')) return json({ rows:inventory ? [row('Boarding School Review','34737000')] : siteActivity ? [row('boardingschoolreview.com','34737000')] : [] });
      throw Error('Unexpected request');
    });
    const companyId = new Types.ObjectId();
    const ctx = { organizationId:new Types.ObjectId(),companyId,now:new Date(),fetch:fetcher,access:{connectionId:new Types.ObjectId(),credential:'refresh',sites:['boardingschoolreview.com'],resource:{externalId:`networks/1@${companyId}`}} } as unknown as CapabilityRunContext;
    const result = await admanagerAdsenseRevenue(ctx,range);
    expect(inventory).toBe(!siteActivity);
    expect(result.totalEarnings).toBe(3474);
    expect(result.siteDays).toEqual([{date:'2026-11-01',site:'boardingschoolreview.com',earnings:3474,impressions:120,clicks:3}]);
  });
});
