import type { GamDemand } from './gamDemand';

/** Connected revenue sources remain discoverable even when their latest report has no activity. */
const SOURCES: Record<string, readonly string[]> = {
    revenue_total: ['stripe', 'subscriptions', 'adsense', 'admanager'],
    subscriber_revenue: ['stripe', 'subscriptions'],
    subscribers_active: ['stripe', 'subscriptions'],
    subscriptions_active: ['subscriptions'],
    subscribers_new: ['subscriptions'],
    subscribers_lost: ['subscriptions'],
    mrr_at_risk: ['subscriptions'],
    ad_revenue: ['adsense'],
    gam_adsense_revenue: ['admanager'],
    gam_adsense_impressions: ['admanager'],
    gam_adsense_clicks: ['admanager'],
    adx_revenue: ['admanager'],
    adx_impressions: ['admanager'],
    adx_clicks: ['admanager'],
    prebid_revenue: ['admanager'],
    prebid_impressions: ['admanager'],
    mrr: ['stripe', 'subscriptions'],
    yrr: ['stripe', 'subscriptions'],
};
export function revenueMetricVisible(key: string, connections: readonly { provider: string; status: string; gamDemand?: GamDemand }[]): boolean {
    return (SOURCES[key] ?? []).some(provider => connections.some(connection => connection.provider === provider && connection.status === 'connected' && !(provider === 'admanager' && (key.startsWith('adx_') || key.startsWith('gam_adsense_')) && !key.endsWith('_revenue') && connection.gamDemand?.[key.startsWith('adx_') ? 'adx' : 'adsense']?.status === 'no_activity')));
}

/** Card visibility follows the selected site's reporting period, not connection-wide demand history. */
export function adRevenueCardVisible(key: string, metric?: { current: number; series: { value: number }[] }): boolean {
    if (!['ad_revenue', 'gam_adsense_revenue', 'adx_revenue'].includes(key)) return true;
    if (!metric) return false;
    return Number.isFinite(metric.current) && metric.current !== 0
        || metric.series.some(point => Number.isFinite(point.value) && point.value !== 0);
}
