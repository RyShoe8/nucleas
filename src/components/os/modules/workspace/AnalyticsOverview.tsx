'use client';
import { useState } from 'react';
import TimeSeriesChart from '@/components/ui/TimeSeriesChart';
import type { OsMetric } from '../CompanySnapshot';
import { formatMetric, ChangeBadge } from '../CompanySnapshot';
import { adRevenueCardVisible } from '@/lib/metrics/revenueVisibility';
import { analyticsInsights } from '@/lib/metrics/analyticsInsights';

export default function AnalyticsOverview({ metrics, onExplore, onCategory, onConnections }: { metrics: OsMetric[]; onExplore: (key: string) => void; onCategory: (category: string) => void; onConnections?: () => void }) {
    const preferred = ['sessions', 'contacts_total', 'revenue_total', 'bookings_new', 'users_new', 'search_clicks', 'customers_new'].flatMap(key => metrics.find(m => m.key === key) ?? []);
    const selected = [...preferred, ...metrics.filter(m => !preferred.includes(m))].filter(m => adRevenueCardVisible(m.key, m)).slice(0, 4);
    const [focused, setFocused] = useState<string>();
    const metric = selected.find(m => m.key === focused) ?? selected[0];
    const insights = analyticsInsights(metrics);
    const categories = [
        { title: 'Traffic', description: 'Visits, acquisition and search visibility', match: (m: OsMetric) => /sessions|visitors|page_views|search_|ai_/.test(m.key) && !m.key.startsWith('social_') },
        { title: 'Audience', description: 'Email contacts, leads and customers', match: (m: OsMetric) => /contacts|leads|users|customers|bookings/.test(m.key) },
        { title: 'Revenue', description: 'Sales, recurring income and advertising', match: (m: OsMetric) => m.unit === 'money' || /subscribers|subscriptions|adx_|prebid_|gam_adsense_|payments/.test(m.key) },
        { title: 'Social', description: 'Website traffic from each social platform', match: (m: OsMetric) => m.key.startsWith('social_sessions_') },
    ];
    const shown = (m: OsMetric) => m.warning ? 'Check source' : m.unit === 'money' && m.currency ? new Intl.NumberFormat('en-US', { style: 'currency', currency: m.currency }).format(m.current / 100) : m.unit === 'money' ? 'Currency unavailable' : formatMetric(m.unit, m.current);
    return <div className="space-y-6">
        {metric && <article aria-label="Performance pulse" className="overflow-hidden rounded-2xl border border-border bg-background-card">
            <div className="grid grid-cols-2 border-b border-border sm:grid-cols-4">
                {selected.map(m => <button type="button" key={m.key} onClick={() => setFocused(m.key)} aria-pressed={m.key === metric.key} className="border-b-2 border-transparent p-3 text-left hover:bg-primary/5 aria-pressed:border-primary aria-pressed:bg-primary/5 sm:p-4">
                    <span className="block text-xs text-text-secondary">{m.label}</span><strong className="my-1 block text-2xl tabular-nums">{shown(m)}</strong><ChangeBadge change={m.warning ? null : m.change} />
                </button>)}
            </div>
            <div className="space-y-3 p-4 sm:p-6">
                <div className="flex items-center justify-between gap-2"><div><h3 className="font-semibold">{metric.label}</h3><p className="text-xs text-text-secondary">{metric.source ?? 'Company evidence'} · {metric.kind === 'snapshot' ? `Latest observation${metric.asOf ? ' · ' + metric.asOf : ''}` : metric.coverage ? `${metric.coverage.observed}/${metric.coverage.days} days recorded` : 'Observed period total'}</p></div>
                    <button type="button" className="ui-button" aria-label={`Explore ${metric.label}`} onClick={() => onExplore(metric.key)}>Details →</button></div>
                {metric.warning ? <p>{metric.warning}</p> : <TimeSeriesChart key={metric.key} points={metric.series} label={metric.label} start={metric.coverage?.start} end={metric.coverage?.end} height={240} format={v => metric.unit === 'money' ? metric.currency ? new Intl.NumberFormat('en-US', { style: 'currency', currency: metric.currency }).format(v / 100) : 'Currency unavailable' : formatMetric(metric.unit, v)} />}
            </div>
        </article>}
        <section aria-label="What needs attention" className="space-y-3">
            <div><h3 className="font-semibold">What needs attention</h3><p className="text-xs text-text-secondary">Signals from recorded data. Open a signal to investigate before taking action.</p></div>
            {insights.length ? <div className="grid gap-3 lg:grid-cols-3">{insights.map(i => <button key={i.key} onClick={() => onExplore(i.key)} className="rounded-xl border border-border bg-background-card/50 p-4 text-left hover:border-primary/60">
                <span className={`text-[10px] uppercase tracking-widest ${i.tone === 'attention' ? 'text-amber-300' : i.tone === 'opportunity' ? 'text-emerald-400' : 'text-text-secondary'}`}>{i.tone === 'quality' ? 'Data quality' : i.tone === 'attention' ? 'Investigate' : 'Opportunity'}</span>
                <h4 className="my-2 text-sm font-medium">{i.title}</h4><p className="text-xs leading-relaxed text-text-secondary">{i.detail}</p><span className="mt-3 block text-xs text-primary">{i.action} →</span>
            </button>)}</div> : <div className="rounded-xl border border-border border-dashed p-4 text-sm text-text-secondary">{metrics.length ? 'No high-confidence signals from the available observations. Explore the domains below to inspect trends and comparison coverage.' : 'No observations available yet. Connect a data source, or sync an existing connection to build the first view.'}{!metrics.length && onConnections && <button className="ui-button ml-2" onClick={onConnections}>Open connections</button>}</div>}
        </section>
        <details className="space-y-3"><summary className="cursor-pointer text-sm">Report categories</summary><div className="grid gap-3 sm:grid-cols-2">{categories.map(c => {
            const observed = metrics.filter(c.match);
            return <button key={c.title} className="flex items-center justify-between gap-3 rounded-xl border border-border p-4 text-left hover:bg-primary/5 hover:border-primary/50" onClick={() => onCategory(c.title)}><span><span className="block font-medium">{c.title}</span><span className="mt-1 block text-xs text-text-secondary">{c.description}</span></span><span className="shrink-0 text-xs text-text-secondary">{observed.length ? `${observed.length} metric${observed.length === 1 ? '' : 's'}` : 'Set up / explore'} <span className="ml-2 text-primary">→</span></span></button>;
        })}</div></details>
    </div>;
}
