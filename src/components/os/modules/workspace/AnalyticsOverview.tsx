'use client';
import TimeSeriesChart from '@/components/ui/TimeSeriesChart';
import type { OsMetric } from '../CompanySnapshot';
import { formatMetric, ChangeBadge } from '../CompanySnapshot';
import { analyticsInsights } from '@/lib/metrics/analyticsInsights';

export default function AnalyticsOverview({ metrics, onExplore, onCategory, onConnections }: { metrics: OsMetric[]; onExplore: (key: string) => void; onCategory: (category: string) => void; onConnections?: () => void }) {
    const selected = ['sessions', 'contacts_total', 'revenue_total', 'bookings_new', 'users_new', 'search_clicks', 'customers_new'].flatMap(key => metrics.find(m => m.key === key) ?? []).slice(0, 4);
    const insights = analyticsInsights(metrics);
    const categories = [
        { title: 'Traffic', description: 'Visits, acquisition and search visibility', match: (m: OsMetric) => /sessions|visitors|search_|ai_/.test(m.key) && !m.key.startsWith('social_') },
        { title: 'Audience', description: 'Email contacts, leads and customers', match: (m: OsMetric) => /contacts|leads|users|customers|subscribers|bookings/.test(m.key) },
        { title: 'Revenue', description: 'Sales, recurring income and advertising', match: (m: OsMetric) => m.unit === 'money' || /adx_|prebid_/.test(m.key) },
        { title: 'Social', description: 'Website traffic from each social platform', match: (m: OsMetric) => m.key.startsWith('social_sessions_') },
    ];
    const shown = (m: OsMetric) => m.warning ? 'Check source' : m.unit === 'money' && m.currency ? new Intl.NumberFormat('en-US', { style: 'currency', currency: m.currency }).format(m.current / 100) : m.unit === 'money' ? 'Currency unavailable' : formatMetric(m.unit, m.current);
    return <div className="space-y-6">
        <section aria-label="Performance pulse" className="grid gap-3 [grid-template-columns:repeat(auto-fit,minmax(min(100%,360px),1fr))]">
            {selected.map(m => <article key={m.key} className="min-w-0 rounded-2xl border border-border bg-background-card p-4">
                <div className="flex justify-between gap-2 text-xs text-text-secondary"><span>{m.label}</span><button type="button" className="ui-button" aria-label={`Explore ${m.label}`} onClick={() => onExplore(m.key)}>Details →</button></div>
                <p className="my-3 text-3xl font-semibold tracking-tight tabular-nums">{shown(m)}</p>
                <div className="flex items-center justify-between gap-2 text-[11px] text-text-secondary"><span>{m.kind === 'snapshot' ? `Latest observation${m.asOf ? ` · ${m.asOf}` : ''}` : 'Observed period total'}</span><ChangeBadge change={m.warning ? null : m.change} /></div>
                {!m.warning && <TimeSeriesChart points={m.series} label={m.label} start={m.coverage?.start} end={m.coverage?.end} format={value => m.unit === 'money' ? m.currency ? new Intl.NumberFormat('en-US', { style: 'currency', currency: m.currency }).format(value / 100) : 'Currency unavailable' : formatMetric(m.unit, value)} />}
                <p className="mt-2 text-[11px] text-text-secondary">{m.source ?? 'Connected source'}{m.coverage ? ` · ${m.coverage.observed}/${m.coverage.days} days` : ''}</p>
            </article>)}
        </section>
        <section aria-label="What needs attention" className="space-y-3">
            <div><h3 className="font-semibold">What needs attention</h3><p className="text-xs text-text-secondary">Signals from recorded data. Open a signal to investigate before taking action.</p></div>
            {insights.length ? <div className="grid gap-3 lg:grid-cols-3">{insights.map(i => <button key={i.key} onClick={() => onExplore(i.key)} className="rounded-xl border border-border bg-background-card/50 p-4 text-left hover:border-primary/60">
                <span className={`text-[10px] uppercase tracking-widest ${i.tone === 'attention' ? 'text-amber-300' : i.tone === 'opportunity' ? 'text-emerald-400' : 'text-text-secondary'}`}>{i.tone === 'quality' ? 'Data quality' : i.tone === 'attention' ? 'Investigate' : 'Opportunity'}</span>
                <h4 className="my-2 text-sm font-medium">{i.title}</h4><p className="text-xs leading-relaxed text-text-secondary">{i.detail}</p><span className="mt-3 block text-xs text-primary">{i.action} →</span>
            </button>)}</div> : <div className="rounded-xl border border-border border-dashed p-4 text-sm text-text-secondary">{metrics.length ? 'No high-confidence signals from the available observations. Explore the domains below to inspect trends and comparison coverage.' : 'No observations available yet. Connect a data source, or sync an existing connection to build the first view.'}{!metrics.length && onConnections && <button className="ui-button ml-2" onClick={onConnections}>Open connections</button>}</div>}
        </section>
        <section aria-label="Explore analytics" className="space-y-3"><h3 className="font-semibold">Explore your company</h3><div className="grid gap-3 sm:grid-cols-2">{categories.map(c => {
            const observed = metrics.filter(c.match);
            return <button key={c.title} className="flex items-center justify-between gap-3 rounded-xl border border-border p-4 text-left hover:bg-primary/5 hover:border-primary/50" onClick={() => onCategory(c.title)}><span><span className="block font-medium">{c.title}</span><span className="mt-1 block text-xs text-text-secondary">{c.description}</span></span><span className="shrink-0 text-xs text-text-secondary">{observed.length ? `${observed.length} metric${observed.length === 1 ? '' : 's'}` : 'Set up / explore'} <span className="ml-2 text-primary">→</span></span></button>;
        })}</div></section>
    </div>;
}
