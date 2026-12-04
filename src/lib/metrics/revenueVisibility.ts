import type { GamDemand } from './gamDemand';

/** Sources currently feeding the company Revenue cards. */
const SOURCES: Record<string, readonly string[]> = {
    revenue_total: ['stripe', 'adsense', 'admanager'],
    subscriber_revenue: ['stripe'],
    ad_revenue: ['adsense'],
    gam_adsense_revenue: ['admanager'],
    gam_adsense_impressions: ['admanager'],
    gam_adsense_clicks: ['admanager'],
    adx_revenue: ['admanager'],
    adx_impressions: ['admanager'],
    adx_clicks: ['admanager'],
    prebid_revenue: ['admanager'],
    prebid_impressions: ['admanager'],
    mrr: ['stripe'],
    yrr: ['stripe'],
};
export function revenueMetricVisible(key: string, connections: readonly { provider: string; status: string; gamDemand?: GamDemand }[]): boolean {
    return (SOURCES[key] ?? []).some(provider => connections.some(connection => connection.provider === provider && connection.status === 'connected' && !(provider === 'admanager' && (key.startsWith('adx_') || key.startsWith('gam_adsense_')) && connection.gamDemand?.[key.startsWith('adx_') ? 'adx' : 'adsense']?.status === 'no_activity')));
}
