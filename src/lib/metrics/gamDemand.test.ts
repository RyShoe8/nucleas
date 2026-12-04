import { expect, it } from 'vitest';
import { observedGamDemand } from './gamDemand';
import { revenueMetricVisible } from './revenueVisibility';
const now = new Date('2026-12-04T12:00:00Z');
it('detects AdSense independently, retains known demand through quiet refreshes, and scopes by selected sites', () => {
    const data = { domains: ['school.test'], startDate: '2026-11-27', endDate: '2026-12-03', siteDays: [{ site: 'school.test', earnings: 34737, impressions: 10000, clicks: 2 }] };
    const adsense = observedGamDemand(data, now);
    const adx = observedGamDemand({ ...data, siteDays: [] }, now);
    const connections = [{ provider: 'admanager', status: 'connected', gamDemand: { adsense, adx } }];
    expect(revenueMetricVisible('gam_adsense_revenue', connections)).toBe(true);
    expect(revenueMetricVisible('adx_revenue', connections)).toBe(false);
    expect(adsense.observedSites).toEqual(['school.test']);
    expect(observedGamDemand({ ...data, siteDays: [] }, now, adsense).status).toBe('observed');
    expect(observedGamDemand({ ...data, domains: ['another.test'], siteDays: [] }, now, adsense).status).toBe('no_activity');
    expect(revenueMetricVisible('adx_revenue', [{ ...connections[0], gamDemand: { adx: { ...adx, status: 'unavailable' } } }])).toBe(true);
});
