import { expect, it } from 'vitest';
import { observedGamDemand, needsGamProbe } from './gamDemand';
import { revenueMetricVisible } from './revenueVisibility';
const now = new Date('2026-12-04T12:00:00Z');
it('detects AdSense independently, retains known demand through quiet refreshes, and scopes by selected sites', () => {
    const data = { domains: ['school.test'], startDate: '2026-11-27', endDate: '2026-12-03', siteDays: [{ site: 'school.test', earnings: 34737, impressions: 10000, clicks: 2 }] };
    const adsense = observedGamDemand(data, now);
    const adx = observedGamDemand({ ...data, siteDays: [] }, now);
    const connections = [{ provider: 'admanager', status: 'connected', gamDemand: { adsense, adx } }];
    expect(revenueMetricVisible('gam_adsense_revenue', connections)).toBe(true);
    expect(revenueMetricVisible('adx_revenue', connections)).toBe(true);
    expect(revenueMetricVisible('adx_impressions', connections)).toBe(false);
    expect(adsense.observedSites).toEqual(['school.test']);
    expect(observedGamDemand({ ...data, siteDays: [] }, now, adsense).status).toBe('observed');
    expect(observedGamDemand({ ...data, domains: ['another.test'], siteDays: [] }, now, adsense).status).toBe('no_activity');
    expect(revenueMetricVisible('adx_revenue', [{ ...connections[0], gamDemand: { adx: { ...adx, status: 'unavailable' } } }])).toBe(true);
});

it('reprobes GAM on request, a new site selection or unavailable results without reconnecting', () => {
    const previous = {status: 'no_activity' as const, sites: ['boardingschoolreview.com'], checkedAt: now.toISOString()};
    expect(needsGamProbe(previous, previous.sites)).toBe(false);
    expect(needsGamProbe(previous, previous.sites, true)).toBe(true);
    expect(needsGamProbe(previous, ['privateschoolreview.com'])).toBe(true);
    expect(needsGamProbe(previous, ['boardingschoolreview.com', 'privateschoolreview.com'])).toBe(true);
    expect(needsGamProbe({...previous, status: 'unavailable'}, previous.sites)).toBe(true);
    expect(needsGamProbe(undefined, previous.sites)).toBe(true);
    expect(needsGamProbe({...previous, status: 'observed'}, previous.sites)).toBe(false);
});
