import { afterEach, expect, it, vi } from 'vitest';
import { adsCustomer, googleAdsKeywordIdeas, listGoogleAdsAccounts } from './googleAds';
import type { CapabilityRunContext } from '../types';
const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status });
afterEach(() => vi.unstubAllEnvs());
it('discovers enabled clients through managers and preserves the manager route', async () => {
  const fetchImpl = vi.fn(async (url: string, init?: RequestInit) => {
    if (url.endsWith('listAccessibleCustomers')) return json({ resourceNames: ['customers/1234567890'] });
    expect(init?.headers).toMatchObject({ 'login-customer-id': '1234567890' });
    return json({ results: [{ customerClient: { id: '1234567890', manager: true, status: 'ENABLED' } }, { customerClient: { id: '9876543210', descriptiveName: 'Company', status: 'ENABLED', currencyCode: 'USD' } }, { customerClient: { id: '1111111111', status: 'CANCELED' } }] });
  });
  expect(await listGoogleAdsAccounts(fetchImpl, 'token')).toEqual([{ externalId: '1234567890/9876543210', label: 'Company', detail: 'Account 9876543210 · USD · via manager 1234567890' }]);
  expect(adsCustomer('1234567890/9876543210@0123456789abcdef01234567')).toEqual({ manager: '1234567890', customer: '9876543210' });
  expect(() => adsCustomer('https://other.example')).toThrow('Choose a Google Ads');
});
it('preserves unknown values and converts bid micros once, with market and provenance', async () => {
  vi.stubEnv('GOOGLE_CLIENT_ID', 'test'); vi.stubEnv('GOOGLE_CLIENT_SECRET', 'test');
  const fetchImpl = vi.fn(async (url: string, init?: RequestInit) => {
    if (url.includes('oauth2')) return json({ access_token: 'token' });
    if (url.endsWith('googleAds:search')) return json({ results: [{ customer: { currencyCode: 'USD' } }] });
    expect(JSON.parse(String(init?.body))).toMatchObject({ keywordSeed: { keywords: ['email signature'] }, geoTargetConstants: ['geoTargetConstants/2840'], language: 'languageConstants/1000', keywordPlanNetwork: 'GOOGLE_SEARCH' });
    expect(init?.headers).toMatchObject({ 'login-customer-id': '1234567890' });
    return json({ results: [{ text: 'signature', keywordIdeaMetrics: { avgMonthlySearches: '1200', lowTopOfPageBidMicros: '347370000', monthlySearchVolumes: [{ year: '2026', month: 'NOVEMBER', monthlySearches: '0' }] } }, { text: 'unknown' }], nextPageToken: 'more' });
  });
  const ctx = { fetch: fetchImpl, now: new Date('2026-12-02T00:00:00Z'), access: { credential: 'refresh', resource: { externalId: '1234567890/9876543210' } } } as unknown as CapabilityRunContext;
  const out = await googleAdsKeywordIdeas(ctx, { keywords: 'email signature', country: '2840', languageId: '1000', limit: 30 });
  expect(out).toMatchObject({ currency: 'USD', hasMore: true, geoTargetId: '2840', ideas: [{ averageMonthlySearches: 1200, lowTopOfPageBid: 347.37, highTopOfPageBid: null, monthlySearches: [{ searches: 0 }] }, { averageMonthlySearches: null, lowTopOfPageBid: null }] });
});
it('reports API permission failures rather than an empty account list', async () => {
  await expect(listGoogleAdsAccounts(async () => json({}, 403), 'token')).rejects.toMatchObject({ code: 'needs_setup', message: expect.stringContaining('Basic or Standard') });
});
