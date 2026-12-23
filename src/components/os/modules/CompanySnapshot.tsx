'use client';
import ObservedExportMenu from './workspace/ObservedExportMenu';
import ErrorMessage from '@/components/os/errors/ErrorMessage';
import TimeSeriesChart from '@/components/ui/TimeSeriesChart';
import AnalyticsBreakdown from './workspace/AnalyticsBreakdown';
import ShareMetric,{metricMessage} from './comms/ShareMetric';
import AnalyticsDateSelector from './workspace/AnalyticsDateSelector';
import AnalyticsOverview from './workspace/AnalyticsOverview';
import AnalyticsLearning from './workspace/AnalyticsLearning';

import { useEffect, useState, type ReactNode } from 'react';
import { useOsAuth } from '@/hooks/os/useOsAuth';
import { SOCIAL_PLATFORMS } from '@/lib/metrics/social';
import { revenueMetricVisible, adRevenueCardVisible } from '@/lib/metrics/revenueVisibility';
import PrebidExchanges from './PrebidExchanges';
import SubscriptionProducts from './SubscriptionProducts';
import type { OsConnection } from './companyTypes';
import { useSurfaceAction,periodCommand } from '@/lib/voice/desktopActions';
import { periodDates, type PeriodCoverage } from '@/lib/metrics/period';
import ServiceDataPanel from './ServiceDataPanel';
import { buildObservedExport, exportFileName, type ExportFormat } from '@/lib/metrics/observedExport';

/** Mirrors the server InvocationView fields the UI needs. */
export interface OsInvocation {
    id: string;
    capabilityId: string;
    title: string;
    kind: 'read' | 'write';
    providerName: string;
    status: string;
    summary?: string;
    error?: string;
    output?: unknown;
    resource?: { label?: string; externalUrl?: string };
    verified?: boolean;
    approvalId?: string;
    requestedBy: 'user' | 'ai' | 'system';
    createdAt: string;
    cached?: boolean;
}

export async function invoke(companyId: string, capabilityId: string, input: unknown = {}): Promise<OsInvocation | { error: string }> {
    const res = await fetch(`/api/os/companies/${companyId}/capabilities/${capabilityId}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ input }),
    });
    const data = (await res.json().catch(() => ({}))) as { invocation?: OsInvocation; error?: string };
    return data.invocation ?? { error: data.error ?? `Failed (${res.status})` };
}

export interface OsMetric {
    coverage?: PeriodCoverage;
    source?: string;
    asOf?: string;
    updatedAt?: string;
    currency?: string;
    warning?: string;
    note?: string;
    key: string;
    label: string;
    unit: 'count' | 'money' | 'percent' | 'position';
    kind: 'daily' | 'snapshot';
    stage?: string;
    series: { date: string; value: number }[];
    current: number;
    previous: number | null;
    change: number | null;
    lastDay: { date: string; value: number } | null;
}

const nf = new Intl.NumberFormat('en-US');
export function formatMetric(unit: OsMetric['unit'], value: number | null | undefined): string {
    if (value == null) return '–';
    if (unit === 'money') return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 2 }).format(value / 100);
    return nf.format(Math.round(value));
}

export function ChangeBadge({ change }: { change: number | null }) {
    if (change === null || !Number.isFinite(change)) return <span className="text-[11px] text-text-secondary">–</span>;
    const pct = Math.round(change * 100);
    const tone = pct > 0 ? 'text-emerald-400' : pct < 0 ? 'text-red-400' : 'text-text-secondary';
    return (
        <span className={`text-[11px] tabular-nums ${tone}`}>
            {pct > 0 ? '▲' : pct < 0 ? '▼' : ''} {Math.abs(pct)}%
        </span>
    );
}

function MetricChart({ series, label, start, end, format, height = 180 }: { series: { value: number; date?: string }[]; label: string; start?: string; end?: string; format?: (value: number) => string; height?: number }) {
    return <TimeSeriesChart label={label} points={series.filter(p => p.date).map(p => ({ date: p.date!, value: p.value }))} start={start} end={end} format={format} height={height} />;
}

interface MetricSlot {
    key: string;
    label: string;
    unit: OsMetric['unit'];
    kind: OsMetric['kind'];
}

/** Opening one of these also shows the product and plan table. */
const SUBSCRIPTION_METRICS = new Set(['subscriber_revenue', 'mrr', 'yrr', 'subscribers_active', 'subscriptions_active', 'subscribers_new', 'subscribers_lost', 'mrr_at_risk']);

const SOURCE_REPORTS = [
    { label: 'Google Analytics', matches: (m: OsMetric) => m.source === 'ga4' },
    { label: 'Search Console', matches: (m: OsMetric) => m.source === 'gsc' },
    { label: 'AdSense', matches: (m: OsMetric) => m.key === 'ad_revenue' || m.key.startsWith('gam_adsense_') },
    { label: 'AdX', matches: (m: OsMetric) => m.key.startsWith('adx_') },
    { label: 'Prebid', matches: (m: OsMetric) => m.key.startsWith('prebid_') },
    { label: 'Social traffic', matches: (m: OsMetric) => m.key.startsWith('social_sessions_') },
];

const METRIC_GROUPS: { title: string; metrics: MetricSlot[] }[] = [
    {
        title: 'Traffic',
        metrics: [
            { key: 'page_views', label: 'Page views', unit: 'count', kind: 'daily' },
            { key: 'sessions', label: 'Sessions', unit: 'count', kind: 'daily' },
            { key: 'new_visitors', label: 'New visitors', unit: 'count', kind: 'daily' },
            { key: 'total_visitors', label: 'Daily visitors (sum)', unit: 'count', kind: 'daily' },
            { key: 'search_clicks', label: 'Search clicks', unit: 'count', kind: 'daily' },
            { key: 'search_impressions', label: 'Search impressions', unit: 'count', kind: 'daily' },
            { key: 'ai_citations', label: 'AI citations', unit: 'count', kind: 'snapshot' },
            { key: 'ai_clicks', label: 'AI clicks', unit: 'count', kind: 'daily' },
        ],
    },
    {
        title: 'Audience',
        metrics: [
            { key: 'leads_new', label: 'New leads', unit: 'count', kind: 'daily' },
            { key: 'users_new', label: 'New users', unit: 'count', kind: 'daily' },
            { key: 'bookings_new', label: 'Bookings created', unit: 'count', kind: 'daily' },
            { key: 'customers_total', label: 'Customers', unit: 'count', kind: 'snapshot' },
            { key: 'contacts_total', label: 'Email contacts', unit: 'count', kind: 'snapshot' },
            { key: 'customers_new', label: 'New customers', unit: 'count', kind: 'daily' },
        ],
    },
    {
        title: 'Revenue',
        metrics: [
            { key: 'revenue_total', label: 'Revenue', unit: 'money', kind: 'daily' },
            { key: 'revenue_net', label: 'Net revenue', unit: 'money', kind: 'daily' },
            { key: 'payments', label: 'Payments', unit: 'count', kind: 'daily' },
            { key: 'subscriber_revenue', label: 'Subscriber revenue', unit: 'money', kind: 'daily' },
            { key: 'mrr', label: 'MRR', unit: 'money', kind: 'snapshot' },
            { key: 'yrr', label: 'YRR', unit: 'money', kind: 'snapshot' },
            { key: 'subscribers_active', label: 'Paying subscribers', unit: 'count', kind: 'snapshot' },
            { key: 'subscriptions_active', label: 'Active subscriptions', unit: 'count', kind: 'snapshot' },
            { key: 'subscribers_new', label: 'New subscribers', unit: 'count', kind: 'daily' },
            { key: 'subscribers_lost', label: 'Lost subscribers', unit: 'count', kind: 'daily' },
            { key: 'mrr_at_risk', label: 'MRR at risk', unit: 'money', kind: 'snapshot' },
            { key: 'ad_revenue', label: 'AdSense revenue', unit: 'money', kind: 'daily' },
            { key: 'gam_adsense_revenue', label: 'AdSense revenue (GAM)', unit: 'money', kind: 'daily' },
            { key: 'gam_adsense_impressions', label: 'AdSense impressions (GAM)', unit: 'count', kind: 'daily' },
            { key: 'gam_adsense_clicks', label: 'AdSense clicks (GAM)', unit: 'count', kind: 'daily' },
            { key: 'adx_revenue', label: 'AdX revenue', unit: 'money', kind: 'daily' },
            { key: 'adx_impressions', label: 'AdX impressions', unit: 'count', kind: 'daily' },
            { key: 'adx_clicks', label: 'AdX clicks', unit: 'count', kind: 'daily' },
            { key: 'prebid_revenue', label: 'Prebid revenue (est.)', unit: 'money', kind: 'daily' },
            { key: 'prebid_impressions', label: 'Prebid impressions', unit: 'count', kind: 'daily' },
        ],
    },
];


function MetricCard({ m, slot: given, onExplore, expanded = false }: { m?: OsMetric; slot: MetricSlot; onExplore?: (key: string) => void; expanded?: boolean }) {
    const [open, setOpen] = useState(expanded);
    // A verified subscription figure carries its own exact name ("Active MRR", "Paying accounts").
    const slot = m?.source === 'Subscription analytics' ? { ...given, label: m.label } : given;
    const c = m?.coverage;
    const shown = (n: number) => m?.unit === 'money' && m.currency ? new Intl.NumberFormat('en-US', { style: 'currency', currency: m.currency }).format(n / 100) : formatMetric(m?.unit ?? 'count', n);
    const value = !m ? '–' : m.unit === 'money' ? m.currency && !m.warning ? new Intl.NumberFormat('en-US', { style: 'currency', currency: m.currency }).format(m.current / 100) : '–' : formatMetric(m.unit, m.current);
    return <div className="rounded-xl border border-border bg-background-card/40 p-3 min-w-0 space-y-1">
        <div className="flex items-baseline justify-between gap-2"><span className="text-xs text-text-secondary">{slot.label}</span><ChangeBadge change={m?.warning ? null : m?.change ?? null} /></div>
        {m?.series.length ? <button type="button" className="block text-left text-2xl font-semibold tabular-nums hover:text-primary" onClick={() => onExplore ? onExplore(slot.key) : setOpen(v => !v)} title={`Open ${slot.label}: each day, the source and how complete it is`}>{value} <span className="align-middle text-xs font-normal text-primary">{open ? 'Hide details' : 'Details →'}</span></button> : <div className="text-2xl font-semibold tabular-nums">{value}</div>}
        {m && open ? <section aria-label={`${slot.label} details`} className="py-4">
            <div className="space-y-4 text-sm">
                <p><span className="text-3xl font-semibold tabular-nums">{value}</span> <ChangeBadge change={m.warning ? null : m.change ?? null} /><span className="ml-2 text-text-secondary">{c ? `${c.start} to ${c.end}${m.previous !== null && m.previous !== undefined ? `, against ${shown(m.previous)} in the ${c.days} days before` : ''}` : `Latest value${m.asOf ? `, ${m.asOf}` : ''}`}</span></p>
                {m.warning ? <p className="text-amber-300">{m.warning}</p> : <MetricChart series={m.series} label={slot.label} start={c?.start} end={c?.end} format={shown} height={180} />}
                {c ? <p className={c.observed < c.days ? 'text-amber-300' : 'text-text-secondary'}>{c.observed} of {c.days} days have a recorded value{c.observed < c.days ? '. The total covers only those days; a missing day is unknown, not zero.' : '.'}</p> : null}
                <p className="text-xs text-text-secondary">Source: {m.source ?? 'Company evidence'}{m.updatedAt ? ` · stored ${new Date(m.updatedAt).toLocaleString()}` : ''}. Use the timeframe at the top of Analytics to see a longer or shorter period.</p>
            </div>
        </section> : null}
        <p className="text-[11px] text-text-secondary">{!m ? 'No observations for this period' : c ? `${c.start} → ${c.end}` : `Latest observation${m.asOf ? ` · ${m.asOf}` : ''}`}</p>
        {c && <p className={`text-[11px] ${c.observed < c.days ? 'text-amber-300' : 'text-text-secondary'}`}>{c.observed}/{c.days} days recorded{c.observed < c.days ? ' · partial total' : ''}</p>}
        {!open && m?.series.length && !m.warning ? <MetricChart series={m.series} label={slot.label} start={c?.start} end={c?.end} format={(value) => m.unit === 'money' && m.currency ? new Intl.NumberFormat('en-US', { style: 'currency', currency: m.currency, maximumFractionDigits: 2 }).format(value / 100) : formatMetric(m.unit, value)} /> : null}
        {m && <details className="text-[11px] text-text-secondary"><summary className="cursor-pointer">Source & accuracy</summary>
            <p>{m.source ?? 'Company evidence'}{m.updatedAt ? ` · stored ${new Date(m.updatedAt).toLocaleString()}` : ''}</p>
            {m.warning && <p className="text-amber-300">{m.warning}</p>}
            {m.note && <p className="text-text-secondary">{m.note}</p>}
            {c && <p>Comparison: {c.previousStart} → {c.previousEnd}. {c.previousObserved}/{c.days} days recorded. Change requires two complete periods and a nonzero baseline. Missing dates are never zero.</p>}
            {slot.key === 'total_visitors' && <p>Sum of daily visitors, not distinct people over the period. Returning visitors can count on multiple days.</p>}{m.source === 'ga4' && <p>Selected Analytics properties are summed. People or traffic recorded in more than one property are not deduplicated.</p>}
            {m.source === 'gsc' && <p>Search Console reporting is delayed; recent days may not have arrived.</p>}
            {m.kind === 'snapshot' && <p>A point-in-time measurement, not a period total.</p>}
        </details>}
    </div>;
}

function MetricGroup({ title, slots, metrics, onExplore }: { title: string; slots: MetricSlot[]; metrics: Map<string, OsMetric>; onExplore?: (key: string) => void }) {
    const visibleSlots = slots.filter(slot => adRevenueCardVisible(slot.key, metrics.get(slot.key)));
    if (!visibleSlots.length) return null;
    return (
        <details className="space-y-2" open>
            <summary className="cursor-pointer text-[11px] uppercase tracking-wider text-text-secondary">{title}</summary>
            <div className="grid [grid-template-columns:repeat(auto-fit,minmax(min(100%,360px),1fr))] gap-3 pt-2">
                {visibleSlots.map((slot) => <MetricCard key={slot.key} m={metrics.get(slot.key)} slot={slot} onExplore={onExplore} />)}
            </div>
        </details>
    );
}

function LiveTile({ title, source, children }: { title: string; source: string; children: ReactNode }) {
    return (
        <div className="rounded-md border border-border p-2.5 min-w-0">
            <div className="flex items-baseline justify-between gap-2 mb-1">
                <span className="text-[11px] text-text-secondary">{title}</span>
                <span className="text-[10px] text-text-secondary">{source}</span>
            </div>
            {children}
        </div>
    );
}

export function timeAgo(iso: string | null): string {
    if (!iso) return 'never';
    const mins = Math.round((Date.now() - Date.parse(iso)) / 60_000);
    if (mins < 1) return 'just now';
    if (mins < 60) return `${mins} min ago`;
    const hours = Math.round(mins / 60);
    return hours < 24 ? `${hours} h ago` : `${Math.round(hours / 24)} d ago`;
}

export default function CompanySnapshot({
    companyId,
    companyName = 'Company',
    connections,
    aiCitations,
    aiCitationSeries,
    onActivity,
    site = null,
    period, range, onDates,
    initialAnalytics = false,
    initialMetric,
    analyticsWorkspace = false,
    onOpenAnalytics,
    onConnections,
    onSiteChange,
}: {
    companyId: string;
    companyName?: string;
    connections: OsConnection[];
    aiCitations: number;
    aiCitationSeries: { date: string; value: number }[];
    onActivity: () => void;
    /** One website's numbers; null for every website together. */
    site?: string | null;
    period: number;
    range: { start: string; end: string } | null;
    onDates: (period: number, range: { start: string; end: string } | null) => void;
    initialAnalytics?: boolean;
    initialMetric?: string;
    analyticsWorkspace?: boolean;
    onOpenAnalytics?: (metric?: string) => void;
    onConnections?: () => void;
    onSiteChange?: (site: string | null) => void;
    onAllSites?: () => void;
}) {
    const auth = useOsAuth();
    const has = (provider: string) => connections.some((c) => c.provider === provider);
    const hasPerformanceConnection = ['ga4', 'gsc', 'brevo', 'stripe', 'subscriptions', 'adsense', 'admanager', 'ahrefs', 'mercury', 'signups'].some(has);
    type MetricsResponse = { lastSyncedAt: string | null; metrics: OsMetric[]; changes: string[]; sites?: string[]; site?: string | null; companyWideOnly?: string[] };
    const [result, setResult] = useState<{ key: string; data: MetricsResponse | null; error: string | null } | null>(null);
    const [exploring, setExploring] = useState(Boolean(initialMetric) || (!analyticsWorkspace && initialAnalytics)), [selectedMetric, setSelectedMetric] = useState<string | null>(initialMetric ?? null), [category, setCategory] = useState('All');
    const [sourceReport, setSourceReport] = useState('');
    const [metricSearch, setMetricSearch] = useState('');
    const [showUntracked, setShowUntracked] = useState(false);
    const explore = (key: string) => { if (!analyticsWorkspace && onOpenAnalytics) return onOpenAnalytics(key); setExploring(true); setSelectedMetric(key); };
    const [reloadKey, setReloadKey] = useState(0);
    const [serviceBusiness, setServiceBusiness] = useState(false);
    const [syncing, setSyncing] = useState(false);
    const [message, setMessage] = useState<string | null>(null);
    const [seo, setSeo] = useState<string | null>(null);
    const [cash, setCash] = useState<string | null>(null);
    const chart = useSurfaceAction({
        id:'analytics', companyId,
        match:t=>Boolean(periodCommand(t)) || /^(?:show(?: me)?|switch to) (?:the )?(revenue|traffic|social|audience)(?: data| charts?)?$/i.test(t),
        execute(t){
            const days=periodCommand(t);
            if(days){
                const dates=periodDates(days,new Date());
                onDates(days,[7,14,28,90].includes(days)?null:{start:dates[0],end:dates.at(-1)!});
                return {message:'Selected the last '+days+' completed days.',verified:():boolean=>chart.current?.dataset.days===String(days)};
            }
            const name=t.match(/revenue|traffic|social|audience/i)![0].toLowerCase();
            setCategory(name[0].toUpperCase()+name.slice(1));
            setExploring(true);setSelectedMetric(null);setMetricSearch('');setSourceReport('');
            return {message:'Showing '+name+'.',verified:():boolean=>chart.current?.dataset.category===name};
        }
    },analyticsWorkspace);
    const requestUrl = `/api/os/companies/${companyId}/metrics?period=${period}${site ? `&site=${encodeURIComponent(site)}` : ''}${range ? `&start=${range.start}&end=${range.end}` : ''}`;
    const requestKey = `${requestUrl}#${reloadKey}`;
    // Never label a previous company's or period's response with the newly selected range.
    const data = result?.key === requestKey ? result.data : null;
    const loadError = result?.key === requestKey ? result.error : null;

    useEffect(() => {
        const controller = new AbortController();
        void fetch(requestUrl, { signal: controller.signal })
            .then(async res => { const body = await res.json(); if (!res.ok) throw new Error(body.error ?? `Could not load metrics (${res.status}).`); return body; })
            .then(body => { if (!controller.signal.aborted) setResult({ key: requestKey, data: body, error: null }); })
            .catch(error => { if (!controller.signal.aborted) setResult({ key: requestKey, data: null, error: error.message }); });
        return () => controller.abort();
    }, [requestUrl, requestKey]);

    const syncNow = async () => {
        setSyncing(true);
        setMessage(null);
        const res = await fetch(`/api/os/companies/${companyId}/metrics/sync`, { method: 'POST' });
        const body = (await res.json().catch(() => ({}))) as { error?: string; results?: { capabilityId: string; title?: string; status: string; error?: string }[] };
        setSyncing(false);
        // Name each source that did not finish, so a missing number can be traced to its cause.
        const problems = (body.results ?? []).filter((r) => r.status !== 'succeeded');
        const describe = (p: { title?: string; capabilityId: string; status: string; error?: string }) => {
            const name = p.title ?? p.capabilityId;
            const detail = p.error ?? p.status.replace(/_/g, ' ');
            return detail.startsWith(name) ? detail : `${name}: ${detail}`;
        };
        setMessage(!res.ok ? body.error ?? `Sync failed (${res.status})` : problems.length ? problems.map(describe).join(' · ') : null);
        setReloadKey((k) => k + 1);
        onActivity();
    };

    const runSeo = async (capabilityId: string) => {
        setSeo('Working…');
        const res = await invoke(companyId, capabilityId);
        if (!('id' in res)) {
            setSeo(res.error);
        } else {
            setSeo(res.status === 'succeeded' || res.status === 'verified' ? res.summary ?? 'Done' : res.error ?? res.status);
        }
        onActivity();
    };

    const revealCash = async () => {
        setCash('Loading…');
        const res = await invoke(companyId, 'finance.cash.read');
        if (!('id' in res)) {
            setCash(res.error);
            return;
        }
        if (res.status !== 'succeeded') {
            setCash(res.error ?? res.status);
            return;
        }
        const out = res.output as { totalAvailable: number };
        setCash(formatMetric('money', Math.round(out.totalAvailable * 100)));
    };

    const citationDates = periodDates(period, new Date());
    const citationMetric: OsMetric = {
        key: 'ai_citations', label: 'AI citations', unit: 'count', kind: 'snapshot', series: aiCitationSeries.filter(row => row.date >= citationDates[0] && row.date <= citationDates.at(-1)!), source: 'Company citation evidence',
        current: aiCitations,
        previous: null,
        change: null,
        lastDay: null,
    };
    const metrics = new Map([...(data?.metrics ?? []), ...(!range && (aiCitations > 0 || aiCitationSeries.length > 0) ? [citationMetric] : [])].map((metric) => [metric.key, metric]));
    const reports = SOURCE_REPORTS.filter(report => [...metrics.values()].some(report.matches));
    const activeReport = exploring && category === 'All' ? reports.find(report => report.label === sourceReport) : undefined;
    const selected = selectedMetric ? metrics.get(selectedMetric) : undefined;
    const summaryMetrics = ['revenue_total', 'sessions', 'leads_new', 'customers_new', 'bookings_new', 'search_clicks'].map(k => metrics.get(k)).filter((m): m is OsMetric => Boolean(m) && (m!.unit !== 'money' || revenueMetricVisible(m!.key, connections))).slice(0, 4);
    const [exporting, setExporting] = useState<ExportFormat | null>(null);
    const [share,setShare]=useState<{key:string;name:string}>();
    const chartKey=requestKey+'|'+selectedMetric;
    const chartMessage=selected&&metricMessage(companyName+(site?' · '+site:''),selected);
    const shareAction=useSurfaceAction({
        id:'share',companyId,
        match:t=>/^(?:send|share) (?:this|that|the)(?: chart| graph| metric)? (?:to|with) .+$/i.test(t),
        execute(t){
            if(!chartMessage)return {message:'Open a metric with observed daily data first.'};
            setShare({key:chartKey,name:t.split(/ (?:to|with) /i)[1]});
            return {message:'Review the chart and recipient in the Comms draft.'};
        }
    },analyticsWorkspace);
    const exportData = async (format: ExportFormat) => {
        setExporting(format);
        try {
            const title = site ?? companyName;
            const blob = await buildObservedExport(format, { title, metrics: [...metrics.values()] });
            const url = URL.createObjectURL(blob);
            const link = document.createElement('a'); link.href = url; link.download = exportFileName(title, format); link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
        } catch (error) {
            setMessage(error instanceof Error ? error.message : 'Export failed.');
        } finally {
            setExporting(null);
        }
    };

    return (
        <section ref={chart} data-voice-scope={chartKey+'|'+category+'|'+sourceReport}
            data-voice-context={['Analytics',site||'All sites',range?range.start+' to '+range.end:'Last '+period+' completed days',sourceReport||category,selected?.label].filter(Boolean).join(' · ')} data-days={period} data-category={category.toLowerCase()} className="space-y-2">
            <div className="flex flex-wrap justify-between gap-2">{!analyticsWorkspace && <button className="ui-button-primary" onClick={() => onOpenAnalytics ? onOpenAnalytics() : setExploring(true)}>Open Analytics →</button>}{(exploring || analyticsWorkspace) && <div className="relative">
                <ObservedExportMenu disabled={!data} exporting={exporting} onExport={format => void exportData(format)} />
            </div>}</div>
            <div className="flex flex-wrap items-center justify-between gap-3">
                <div><h3 className={analyticsWorkspace ? 'text-xl font-semibold tracking-tight' : 'font-medium'}>{analyticsWorkspace ? 'Analytics' : site ? `${site} performance` : 'Company performance'}</h3><p className="text-xs text-text-secondary">{analyticsWorkspace ? `${companyName}${site ? ` · ${site}` : ' · All websites'} · ` : ''}Completed reporting days · compare with the preceding equal period. Source timezones may differ.</p></div>
                <AnalyticsDateSelector period={period} range={range} onChange={onDates} />
            </div>
            {(exploring || analyticsWorkspace) && <label className="inline-flex items-center gap-2 text-sm">Report
                <select className="ui-control" value={activeReport ? `source:${activeReport.label}` : exploring ? category : 'Overview'} onChange={e => {
                    const value = e.target.value;
                    const bySource = value.startsWith('source:');
                    setExploring(value !== 'Overview');
                    setCategory(bySource ? 'All' : value);
                    setSourceReport(bySource ? value.slice(7) : '');
                    setSelectedMetric(null);
                    setMetricSearch('');
                }}>
                    {['Overview', 'All', 'Traffic', 'Audience', 'Revenue', 'Social'].map(c => <option key={c} value={c}>{c === 'All' ? 'All data' : c}</option>)}
                    {reports.length > 0 && <optgroup label="Source reports">{reports.map(r => <option key={r.label} value={`source:${r.label}`}>{r.label}</option>)}</optgroup>}
                </select></label>}
            {analyticsWorkspace && onSiteChange && Boolean(data?.sites?.length) && <label className="block text-xs text-text-secondary">Website<select className="ui-control ml-2" value={site ?? ''} onChange={e => onSiteChange(e.target.value || null)}><option value="">All websites</option>{data?.sites?.map(host => <option key={host} value={host}>{host}</option>)}</select></label>}
            {exploring && !selectedMetric && <label className="block text-xs text-text-secondary">Find a metric<input className="ui-control mt-1 w-full" type="search" placeholder="Search metrics by name or source…" value={metricSearch} onChange={e => setMetricSearch(e.target.value)} /></label>}
            {analyticsWorkspace && exploring && !activeReport && !selectedMetric && <label className="flex items-center gap-2 text-xs text-text-secondary"><input type="checkbox" checked={showUntracked} onChange={e => setShowUntracked(e.target.checked)} />Show metrics without observations</label>}
            {loadError && <ErrorMessage className="text-sm text-amber-300">{loadError} <button onClick={() => setReloadKey(k => k + 1)} className="underline">Retry</button></ErrorMessage>}
            {hasPerformanceConnection ? <div className="flex items-center justify-end gap-2">
                    <span className="text-[11px] text-text-secondary">Last successful sync {timeAgo(data?.lastSyncedAt ?? null)}</span>
                    {auth.isManagerOrAdmin ? (
                        <button
                            type="button"
                            onClick={syncNow}
                            disabled={syncing}
                            className="text-[11px] px-2 py-0.5 rounded border border-border hover:bg-background-card disabled:opacity-60"
                        >
                            {syncing ? 'Syncing…' : 'Sync now'}
                        </button>
                    ) : null}
                </div> : null}
            {message ? <p className="text-[11px] text-amber-400">{message}</p> : null}

            {data && data.changes.length ? (
                <details><summary className="cursor-pointer text-sm text-text-secondary">Period changes ({data.changes.length})</summary><ul className="py-2 space-y-1">
                    {data.changes.map((c) => (
                        <li key={c} className="text-xs">
                            {c}
                        </li>
                    ))}
                </ul></details>
            ) : null}

            {!range && <ServiceDataPanel period={period} companyId={companyId} onEnabled={setServiceBusiness} />}
            {analyticsWorkspace && !exploring && data && <AnalyticsOverview metrics={[...metrics.values()]} onExplore={explore} onCategory={c => { setCategory(c); setExploring(true); setSelectedMetric(null); }} onConnections={onConnections} />}
            {!analyticsWorkspace && !exploring && <div className="grid [grid-template-columns:repeat(auto-fit,minmax(min(100%,360px),1fr))] gap-3">{(summaryMetrics.length ? summaryMetrics : [...metrics.values()].filter(m => adRevenueCardVisible(m.key, m)).slice(0, 4)).map(m => <MetricCard key={m.key} m={m} slot={m} onExplore={explore} />)}</div>}
            {exploring && selectedMetric && !selected && data && <div role="status" className="ui-card space-y-3 p-4"><h4 className="font-medium">{METRIC_GROUPS.flatMap(g => g.metrics).find(m => m.key === selectedMetric)?.label ?? selectedMetric.replace(/_/g, ' ')} isn’t observed in this period</h4><p className="text-sm text-text-secondary">This is unavailable data, not a count of zero. Explore a related observed metric or check its data connection.</p>{METRIC_GROUPS.filter(g => g.metrics.some(m => m.key === selectedMetric)).flatMap(g => g.metrics).filter(m => metrics.has(m.key)).map(m => <button key={m.key} className="ui-button mr-2" onClick={() => explore(m.key)}>View {m.label}</button>)}{selectedMetric === 'subscribers_active' && metrics.has('contacts_total') && <p className="text-xs text-amber-300">Email contacts are available in Audience. They are not a verified count of opted-in email subscribers or paying subscribers.</p>}<button className="ui-button" onClick={() => { setSelectedMetric(null); setCategory('All'); }}>Explore all data</button>{onConnections && <button className="ui-button ml-2" onClick={onConnections}>Check connections</button>}</div>}
            <div ref={shareAction} className="min-h-px">{exploring&&chartMessage&&(share?.key===chartKey?<ShareMetric key={chartKey} name={share.name} message={chartMessage} onClose={()=>setShare(undefined)}/>:<button type="button" className="ui-button" onClick={()=>setShare({key:chartKey,name:''})}>Share in Comms</button>)}</div>
            {exploring && selected && <div><button className="ui-button mb-2" onClick={() => setSelectedMetric(null)}>← All metrics</button><MetricCard key={`${selected.key}:${period}:${range?.end}`} m={selected} slot={selected} expanded /></div>}
            {exploring && !selectedMetric && (!activeReport || ['AdSense','AdX','Prebid'].includes(activeReport.label)) && ['All','Revenue'].includes(category) && connections.filter(c=>c.provider==='admanager' && c.status==='connected').map(c=><details key={c.id} className="rounded-xl border border-border p-4 space-y-3" aria-label="Google ad revenue reporting"><summary className="cursor-pointer text-sm text-text-secondary">Google ad reporting · connection & diagnostics</summary><div className="flex flex-wrap items-center justify-between gap-2"><h3 className="font-semibold">Google ad revenue</h3><button className="ui-button" disabled={syncing} onClick={syncNow}>{syncing ? 'Checking…' : 'Refresh reports'}</button></div><div className="grid gap-3 sm:grid-cols-2">{(['adsense','adx'] as const).map(channel=>{const report=c.gamDemand?.[channel];return <div key={channel} className="rounded-xl border border-border p-3 text-sm"><strong>{channel==='adsense'?'AdSense through GAM':'AdX through GAM'}</strong><p className="mt-1 text-text-secondary">{!report ? 'Not checked yet. Refresh reports to discover this source.' : report.status==='no_activity' ? 'Google returned no activity in the checked dates. This does not mean AdSense or AdX is disabled.' : report.status==='unavailable' ? 'Report unavailable. Missing data is not zero.' : 'Activity detected. Available daily observations appear below.'}</p>{report?.startDate && <p className="mt-2 text-xs text-text-secondary">Checked {report.startDate}–{report.endDate} · {report.sites.join(', ')}</p>}{report?.error && <ErrorMessage className="mt-2 text-xs text-amber-300">{report.error}</ErrorMessage>}</div>})}</div>{onConnections && <button className="editor-text-action" onClick={onConnections}>Check network and selected websites →</button>}</details>)}
            {activeReport && !selectedMetric && <MetricGroup title={activeReport.label} slots={[...metrics.values()].filter(m => activeReport.matches(m) && `${m.label} ${m.source ?? ''}`.toLowerCase().includes(metricSearch.toLowerCase()))} metrics={metrics} onExplore={explore} />}
            {exploring && !site && (!selectedMetric || SUBSCRIPTION_METRICS.has(selectedMetric)) && !activeReport && ['All', 'Revenue'].includes(category) && connections.some(c => c.provider === 'subscriptions' && c.status !== 'declared') && <SubscriptionProducts companyId={companyId} period={period} range={range} version={data?.lastSyncedAt} />}
            {exploring && !activeReport && !selectedMetric && METRIC_GROUPS.map((group) => {
                if (category !== 'All' && group.title !== category) return null;
                if (!analyticsWorkspace && serviceBusiness && !range && group.title === 'Audience') return null;
                const slots = (group.title === 'Revenue' ? group.metrics.filter(slot => (metrics.has(slot.key) || revenueMetricVisible(slot.key, connections)) && (showUntracked || !(slot.key.startsWith('adx_') || slot.key.startsWith('gam_adsense_')) || revenueMetricVisible(slot.key, connections) || metrics.get(slot.key)?.series.some(p => p.value !== 0)) && (analyticsWorkspace || !serviceBusiness || !['subscriber_revenue', 'mrr', 'yrr'].includes(slot.key) || has('subscriptions'))) : group.metrics).filter(slot => (!analyticsWorkspace || showUntracked || metrics.has(slot.key) || (group.title === 'Revenue' && revenueMetricVisible(slot.key, connections))) && `${slot.label} ${metrics.get(slot.key)?.source ?? ''}`.toLowerCase().includes(metricSearch.toLowerCase()));
                return slots.length ? <MetricGroup key={group.title} title={group.title} slots={slots} metrics={metrics} onExplore={explore} /> : null;
            })}
            {exploring && !selectedMetric && (!activeReport || activeReport.label === 'Prebid') && ['All', 'Revenue'].includes(category) && revenueMetricVisible('prebid_revenue', connections) && <PrebidExchanges companyId={companyId} period={period} range={range} site={site} showAdx={adRevenueCardVisible("adx_revenue", metrics.get("adx_revenue"))} />}
            {exploring && !selectedMetric && !activeReport && ['All', 'Social'].includes(category) && <MetricGroup title="Social" slots={[...SOCIAL_PLATFORMS, { id: 'other', label: 'Other social' }].map(({ id, label }) => ({ key: `social_sessions_${id}`, label: `${label} visits`, unit: 'count' as const, kind: 'daily' as const })).filter(s => (!analyticsWorkspace || showUntracked || metrics.has(s.key)) && `${s.label} ${metrics.get(s.key)?.source ?? ''}`.toLowerCase().includes(metricSearch.toLowerCase()))} metrics={metrics} onExplore={explore} />}
            {analyticsWorkspace && exploring && !selectedMetric && <p className="text-xs text-text-secondary">Showing {showUntracked ? 'tracked and untracked' : 'observed'} metrics{metricSearch ? ` matching “${metricSearch}”` : ''}. Missing something? <button className="underline text-primary" onClick={onConnections}>Manage data connections</button>.</p>}
            {exploring && !selectedMetric && !activeReport && category === 'All' && <MetricGroup title="Additional observed metrics" slots={[...metrics.values()].filter(m => !METRIC_GROUPS.some(g => g.metrics.some(s => s.key === m.key)) && !m.key.startsWith('social_sessions_') && `${m.label} ${m.source ?? ''}`.toLowerCase().includes(metricSearch.toLowerCase()))} metrics={metrics} onExplore={explore} />}
            {exploring && !range && !site && (!activeReport || ['Google Analytics', 'Search Console', 'Social traffic'].includes(activeReport.label)) && <AnalyticsBreakdown key={`${companyId}:${period}`} companyId={companyId} days={period} traffic={has('ga4') && activeReport?.label !== 'Search Console'} search={has('gsc') && (!activeReport || activeReport.label === 'Search Console')} />}
            {exploring && (range || site) && <p className="text-xs text-text-secondary">Provider breakdowns use the company’s connected property and recent periods. Return to all websites and a preset period to query them. Stored daily data above respects this selection.</p>}
            {hasPerformanceConnection && data === null && !loadError ? <p className="text-xs text-text-secondary">Loading connected performance data…</p> : data && data.metrics.length === 0 && hasPerformanceConnection ? <p className="text-xs text-text-secondary">No connected performance history yet. The first sync backfills 90 days{auth.isManagerOrAdmin ? '; use Sync now to start it.' : '.'}</p> : null}

            {has('ahrefs') || (has('mercury') && auth.isManagerOrAdmin) ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {has('ahrefs') ? (
                        <LiveTile title="SEO" source="Ahrefs">
                            <div className="flex flex-wrap items-center gap-2">
                                <button type="button" onClick={() => runSeo('seo.overview.read')} className="text-[11px] px-2 py-0.5 rounded border border-border hover:bg-background-card">
                                    Check SEO
                                </button>
                                {auth.isManagerOrAdmin ? (
                                    <button type="button" onClick={() => runSeo('seo.project.create')} className="text-[11px] px-2 py-0.5 rounded border border-border hover:bg-background-card">
                                        Set up SEO tracking
                                    </button>
                                ) : null}
                            </div>
                            {seo ? <p className="mt-1 text-[11px] text-text-secondary">{seo}</p> : null}
                        </LiveTile>
                    ) : null}
                    {has('mercury') && auth.isManagerOrAdmin ? (
                        <LiveTile title="Cash available" source="Mercury">
                            {cash ? (
                                <div className="flex items-center gap-2">
                                    <span className="text-lg font-semibold tabular-nums">{cash}</span>
                                    <button type="button" onClick={() => setCash(null)} className="text-[11px] text-text-secondary hover:text-text-primary">
                                        Hide
                                    </button>
                                </div>
                            ) : (
                                <button type="button" onClick={revealCash} className="text-[11px] px-2 py-0.5 rounded border border-border hover:bg-background-card">
                                    Show balance
                                </button>
                            )}
                        </LiveTile>
                    ) : null}
                </div>
            ) : null}
            {analyticsWorkspace && <AnalyticsLearning companyId={companyId} metric={selectedMetric} />}
            {analyticsWorkspace && auth.isManagerOrAdmin && <details className="rounded-xl border border-border p-4 text-sm"><summary className="cursor-pointer font-medium">Reporting integrations</summary><p className="mt-2 text-xs text-text-secondary">Connect a website or reporting system to this company’s measured data.</p><a className="ui-button mt-3 inline-block" href={`/os/reporting/${companyId}`} target="_blank" rel="noopener noreferrer">Website reporting API ↗</a></details>}
        </section>
    );
}
