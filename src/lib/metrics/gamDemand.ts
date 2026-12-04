import { siteKey } from '@/lib/companies/productionDomain';
export type GamChannel = 'adsense' | 'adx';
export type GamDemand = Partial<Record<GamChannel, {
    status: 'observed' | 'no_activity' | 'unavailable';
    checkedAt: string; startDate?: string; endDate?: string; sites: string[];
    observedSites?: string[]; error?: string;
}>>;

export function gamChannel(capabilityId: string): GamChannel | null {
    return capabilityId === 'ads.adx.revenue.read' ? 'adx' : capabilityId === 'ads.gam.adsense.revenue.read' ? 'adsense' : null;
}

/** A zero-only successful report establishes no activity in its window, never that a product is disabled. */
export function observedGamDemand(output: unknown, checkedAt: Date, previous?: GamDemand[GamChannel]): NonNullable<GamDemand[GamChannel]> {
    const data = output as { domains?: string[]; startDate?: string; endDate?: string; siteDays?: { site: string; earnings: number; impressions: number; clicks: number }[] };
    const sites = data.domains ?? [];
    const unchangedScope = previous?.sites.length === sites.length && sites.every(site => previous.sites.includes(site));
    const observedSites = [...new Set([...(unchangedScope ? previous?.observedSites ?? [] : []), ...(data.siteDays ?? []).filter(day => day.earnings !== 0 || day.impressions > 0 || day.clicks > 0).map(day => day.site)])];
    return { status: observedSites.length ? 'observed' : 'no_activity', sites, observedSites, checkedAt: checkedAt.toISOString(), startDate: data.startDate, endDate: data.endDate };
}

/** A short refresh must not stand in for discovery after the selected websites change. */
export function needsGamProbe(previous: GamDemand[GamChannel], sites: string[], requested = false): boolean {
    if (requested || !previous || previous.status === 'unavailable') return true;
    const normalized = (values: string[]) => [...new Set(values.map(siteKey).filter(Boolean))].sort();
    return JSON.stringify(normalized(previous.sites)) !== JSON.stringify(normalized(sites));
}
