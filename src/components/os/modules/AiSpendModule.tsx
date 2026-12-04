'use client';
import ErrorMessage from '@/components/os/errors/ErrorMessage';

import { tokenDetail, tokenLabel } from '@/lib/ai/tokenLabel';
import { useWindowManager } from '@/hooks/os/useWindowManager';

import TimeSeriesChart from '@/components/ui/TimeSeriesChart';
import { spendSeries } from '@/lib/ai/spendSeries';
import { useEffect, useMemo, useState } from 'react';

interface Row {
    key: string;
    label: string;
    detail?: string;
    costMicros: number;
    runs: number;
    inputTokens: number;
    outputTokens: number;
    unknownTokenRuns: number;
}

interface Spend {
    period: string;
    budget: { limitMicros: number | null; spentMicros: number; reservedMicros: number };
    totals: { costMicros: number; runs: number; unknownCostRuns: number; inputTokens: number; outputTokens: number };
    byDay: { date: string; costMicros: number; runs: number; unknownCostRuns?: number }[];
    bySource: Row[];
    byJob?: { key: string; label: string; detail?: string; costMicros: number; runs: number }[];
    byModel: Row[];
    byProvider: Row[];
    byUser: Row[];
    search: { braveQueries: number; googleQueries: number; estimatedMicros: number };
}

function usd(micros: number): string {
    const dollars = micros / 1_000_000;
    return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: dollars !== 0 && Math.abs(dollars) < .01 ? 6 : 2 }).format(dollars);
}

const nf = new Intl.NumberFormat('en-US');

function recentMonths(count: number): string[] {
    const now = new Date();
    return Array.from({ length: count }, (_, i) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1)).toISOString().slice(0, 7));
}

function monthLabel(period: string): string {
    const [y, m] = period.split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, 1)).toLocaleString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
}

function Tile({ label, value, hint }: { label: string; value: string; hint?: string }) {
    return (
        <div className="spend-tile min-w-0">
            <div className="text-[11px] text-text-secondary truncate">{label}</div>
            <div className="text-lg font-semibold tabular-nums leading-tight">{value}</div>
            {hint ? <div className="text-[10px] text-text-secondary">{hint}</div> : null}
        </div>
    );
}

function DailyBars({ days, period }: { days: Spend['byDay']; period: string }) {
    return <TimeSeriesChart points={spendSeries(days, period)} label="Daily AI spend" format={usd} height={220} />;
}

function Breakdown({ title, rows, total, noTokens = false }: { title: string; rows: Row[]; total: number; /** Rows priced from recorded costs, without token counts. */ noTokens?: boolean }) {
    const [expanded, setExpanded] = useState(false);
    if (rows.length === 0) return null;
    return (
        <section className="spend-breakdown">
            <h3 className="text-[11px] uppercase tracking-wider text-text-secondary mb-1">{title}</h3>
            <div className="overflow-x-auto"><table className="w-full text-sm" aria-label={title}>
                <thead className="sr-only"><tr><th scope="col">Name</th><th scope="col">Runs</th><th scope="col">Tokens</th><th scope="col">Cost</th><th scope="col">Share of cost</th></tr></thead>
                <tbody>
                    {(expanded ? rows : rows.slice(0, 5)).map((r) => (
                        <tr key={r.key} className="border-t border-border">
                            <td className="py-1.5 pr-2">
                                <div className="break-words min-w-36">{r.label}</div>
                                {r.detail ? <div className="text-[10px] text-text-secondary">{r.detail}</div> : null}
                            </td>
                            <td className="py-1.5 px-2 text-right tabular-nums text-text-secondary text-xs">{nf.format(r.runs)} runs</td>
                            <td className="py-1.5 px-2 text-right tabular-nums text-text-secondary text-xs whitespace-nowrap" title={noTokens ? undefined : tokenDetail(r)}>{noTokens ? '' : tokenLabel(r)}</td>
                            <td className="py-1.5 px-2 text-right tabular-nums">{usd(r.costMicros)}</td>
                            <td className="py-1.5 pl-2 w-20">
                                <div className="h-1.5 rounded bg-background-card overflow-hidden">
                                    <div className="h-full bg-primary" style={{ width: `${total > 0 ? Math.round((r.costMicros / total) * 100) : 0}%` }} />
                                </div>
                            </td>
                        </tr>
                    ))}
                </tbody>
            </table></div>
            {rows.length > 5 && <button type="button" className="ui-button mt-3" aria-expanded={expanded} onClick={() => setExpanded(value => !value)}>{expanded ? 'Show top 5' : `Show all ${rows.length}`}</button>}
        </section>
    );
}

/** Organization-wide AI spend (administrators). */
export default function AiSpendModule({ embedded = false }: { embedded?: boolean }) {
    const wm = useWindowManager();
    const months = useMemo(() => recentMonths(6), []);
    const [period, setPeriod] = useState(months[0]);
    const [reloadKey, setReloadKey] = useState(0);
    const [data, setData] = useState<Spend | null>(null);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        let cancelled = false;
        const controller = new AbortController();
        void (async () => {
            try {
            const res = await fetch(`/api/os/ai-spend?month=${period}`, { cache: 'no-store', signal: controller.signal });
            const body = (await res.json().catch(() => null)) as (Spend & { error?: string }) | null;
            if (cancelled) return;
            if (!res.ok || !body) {
                setError(body?.error ?? `Failed (${res.status})`);
                setData(null);
            } else {
                setError(null);
                setData(body);
            }
            } catch { if (!cancelled) { setData(null); setError('Could not load spending. Try Refresh.'); } }
        })();
        return () => {
            cancelled = true;
            controller.abort();
        };
    }, [period, reloadKey]);

    return (
        <div className="spend-workspace h-full overflow-y-auto p-4 space-y-4 text-text-primary">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-xl font-semibold">Organization spend</h2>
                    {!embedded && <button type="button" className="ui-button" onClick={() => wm.open('ai-budgets')}>Budgets</button>}
                <button type="button" className="ui-button" onClick={() => { setData(null); setError(null); setReloadKey(n => n + 1); }}>Refresh</button>
                <select value={period} onChange={(e) => { setData(null); setError(null); setPeriod(e.target.value); }} className="h-7 px-2 rounded border border-border bg-background-elevated text-xs" aria-label="Month">
                    {months.map((m) => (
                        <option key={m} value={m}>
                            {monthLabel(m)}
                        </option>
                    ))}
                </select>
            </div>

            {error ? <ErrorMessage className="text-sm text-red-400">{error}</ErrorMessage> : null}
            {!data && !error ? <p className="text-sm text-text-secondary">Loading…</p> : null}

            {data ? (
                <>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                        <Tile label="AI spend" value={usd(data.totals.costMicros)} hint={`${nf.format(data.totals.runs)} runs`} />
                        <Tile
                            label="Budget ledger"
                            value={usd(data.budget.spentMicros)}
                            hint={data.budget.limitMicros ? `limit ${usd(data.budget.limitMicros)}` : 'no limit set'}
                        />
                        <Tile label="Tokens" value={nf.format(data.totals.inputTokens + data.totals.outputTokens)} hint={`${nf.format(data.totals.inputTokens)} in · ${nf.format(data.totals.outputTokens)} out`} />
                        <Tile
                            label="Web search (est.)"
                            value={usd(data.search.estimatedMicros)}
                            hint={`${nf.format(data.search.braveQueries + data.search.googleQueries)} queries, after free tiers`}
                        />
                    </div>

                    {data.totals.unknownCostRuns > 0 ? (
                        <p className="text-xs text-amber-400">
                            {nf.format(data.totals.unknownCostRuns)} completed run(s) have no reported cost, so the total may be understated.
                        </p>
                    ) : null}

                    <section>
                        <h3 className="text-[11px] uppercase tracking-wider text-text-secondary mb-1">Per day</h3>
                        {data.totals.runs ? <DailyBars days={data.byDay} period={data.period} /> : <p className="text-sm text-text-secondary">No AI usage this month.</p>}
                    </section>

                    <div className="spend-breakdowns">
                        <Breakdown title="By provider" rows={data.byProvider ?? []} total={data.totals.costMicros} />
                        {data.byJob?.length ? <Breakdown title="By job" rows={data.byJob.map((row) => ({ ...row, inputTokens: 0, outputTokens: 0, unknownTokenRuns: 0 }))} total={data.totals.costMicros} noTokens /> : null}
                        <Breakdown title="By source" rows={data.bySource} total={data.totals.costMicros} />
                        <Breakdown title="By person" rows={data.byUser} total={data.totals.costMicros} />
                        <Breakdown title="By model" rows={data.byModel} total={data.totals.costMicros} />
                    </div>
                    <p className="text-[11px] text-text-secondary">
                        AI spend sums the settled cost recorded on every AI run this month (UTC). The budget ledger is the organization&apos;s accounting record and can differ slightly while runs are
                        in flight.
                    </p>
                </>
            ) : null}
        </div>
    );
}
