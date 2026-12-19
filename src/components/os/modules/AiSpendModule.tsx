'use client';
import {DeviceTimings} from './SystemHealth';
import ErrorMessage from '@/components/os/errors/ErrorMessage';

import { tokenDetail, tokenLabel } from '@/lib/ai/tokenLabel';
import { useWindowManager } from '@/hooks/os/useWindowManager';

import TimeSeriesChart from '@/components/ui/TimeSeriesChart';
import { spendSeries } from '@/lib/ai/spendSeries';
import type { EventCostMetric } from '@/lib/ai/eventCosts';
import type { OrgAiSpend } from '@/lib/ai/spendReport';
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
    eventCosts?: EventCostMetric[];
    recentCalls?: OrgAiSpend['recentCalls'];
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

function EventCosts({ rows }: { rows: EventCostMetric[] }) {
    const names = { question: 'Question', plan: 'Plan', job: 'Job run' };
    return <section aria-labelledby="event-cost-heading">
        <h3 id="event-cost-heading" className="font-semibold">Cost per result</h3>
        <p className="text-xs text-text-secondary mt-1 mb-3">Whole events, including their model calls and recorded retries.</p>
        <div className="spend-event-costs">
            {rows.map(row => <div key={row.kind} className="spend-tile">
                <h4 className="text-sm font-medium">{names[row.kind]}</h4>
                <dl className="mt-3 space-y-3">
                    <div><dt className="text-xs text-text-secondary">Average cost</dt><dd className="text-2xl font-semibold tabular-nums">{row.averageCostMicros === null ? row.events ? 'Unavailable' : '—' : usd(row.averageCostMicros)}</dd></div>
                    {row.successful !== null && <div className="border-t border-border pt-3"><dt className="text-xs text-text-secondary">Cost per successful {row.kind === 'job' ? 'run' : 'plan'}</dt><dd className="text-lg font-semibold tabular-nums">{row.costPerSuccessMicros === null ? row.unknownCostEvents ? 'Unavailable' : '—' : usd(row.costPerSuccessMicros)}</dd></div>}
                </dl>
                <p className="text-xs text-text-secondary mt-3">{nf.format(row.events)} events{row.successful !== null ? ` · ${nf.format(row.successful)} successful` : ''}</p>
                {row.unknownCostEvents > 0 && <p className="text-xs text-amber-300 mt-1">{nf.format(row.unknownCostEvents)} with incomplete cost data</p>}
            </div>)}
        </div>
        <details className="mt-3 text-xs text-text-secondary"><summary className="cursor-pointer py-2">How these metrics are calculated</summary>
            <div className="space-y-2 pb-2 max-w-3xl">
                <p>Average = recorded event cost ÷ event count. Cost per success = all recorded costs in that category, including failed and rejected work, ÷ successful events. No successes displays a dash; missing costs display Unavailable.</p>
                <p>Questions count Ask responses and failed responses, excluding meetings. Plans count code-plan requests, marketing-plan runs and team-meeting sessions. Other finished job runs, including trials, count as jobs. Individual model calls are not extra events.</p>
                <p>Success means a completed job or marketing-plan run, an approved code plan, or a finalized meeting plan. Results awaiting review do not count as successes. Running jobs and code plans still being generated are excluded.</p>
                <p>Events belong to the UTC month they began; Ask uses the response date and meetings use their first response. Their recorded retries and current outcomes can update later. These are attributed event costs, not an additional charge or a reconciliation of the daily billing graph. Responsibility-design calls and legacy meetings without session IDs are not included.</p>
            </div>
        </details>
    </section>;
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
            <DeviceTimings/>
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

                    {data.eventCosts && <EventCosts rows={data.eventCosts} />}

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
                    {data.recentCalls && <details className="spend-breakdown">
                        <summary className="cursor-pointer font-medium">Recent calls and billing routes</summary>
                        <p className="text-xs text-text-secondary my-3">Latest 20 calls in this month. The provider and credential identify the selected route; the model name alone does not. Costs are Nucleas’s recorded estimates, not confirmed provider charges. A failed or queued call does not prove billable usage.</p>
                        <div className="overflow-x-auto"><table className="w-full text-xs text-left" aria-label="Recent model calls">
                            <thead><tr>{['Time', 'Model', 'Provider / credential', 'Status', 'Tokens in / out', 'Recorded cost'].map(label => <th key={label} className="p-2">{label}</th>)}</tr></thead>
                            <tbody>{data.recentCalls.map(call => <tr key={call.id} className="border-t border-border">
                                <td className="p-2 whitespace-nowrap"><time dateTime={call.at}>{new Date(call.at).toLocaleString()}</time></td>
                                <td className="p-2">{call.model}</td><td className="p-2">{call.provider}<div className="text-text-secondary">{call.credential}</div></td>
                                <td className="p-2">{call.status}
                                    {call.modelCalls === undefined ? <div className="text-text-secondary">No saved transport receipt</div>
                                        : !call.modelCalls.length ? <div className="text-amber-300">No model request recorded</div>
                                        : <details className="mt-1"><summary className="cursor-pointer">{call.modelCalls.length} request receipts</summary>
                                            <ul className="space-y-3 mt-2">{call.modelCalls.map((receipt, index) => <li key={index} className="min-w-56">
                                                <div>{receipt.endpointHost} · HTTP {receipt.httpStatus ?? 'no response'}</div>
                                                <div>Requested: {receipt.requestedModel}</div>
                                                <div>Reported: {receipt.reportedModel ?? 'Not supplied by provider'}</div>
                                                <div>{receipt.state === 'validated' ? 'Usable response validated' : receipt.state.replaceAll('_', ' ')}</div>
                                                {receipt.reportedModel && receipt.reportedModel !== receipt.requestedModel && <div className="text-amber-300">Reported name differs; may be an alias or different model.</div>}
                                                {receipt.requestId && <div className="break-all">Request ID: {receipt.requestId}</div>}
                                                {receipt.responseId && <div className="break-all">Response ID: {receipt.responseId}</div>}
                                                <div>Tokens in / out: {receipt.inputTokens == null ? 'Unavailable' : nf.format(receipt.inputTokens)} / {receipt.outputTokens == null ? 'Unavailable' : nf.format(receipt.outputTokens)}</div>
                                                {receipt.cacheReadTokens !== undefined && <div>Cached input: {nf.format(receipt.cacheReadTokens)} · Cache writes: {nf.format(receipt.cacheWriteTokens ?? 0)}</div>}
                                            </li>)}</ul>
                                        </details>}
                                </td><td className="p-2 whitespace-nowrap">{call.inputTokens === null ? '—' : nf.format(call.inputTokens)} / {call.outputTokens === null ? '—' : nf.format(call.outputTokens)}</td>
                                <td className="p-2 tabular-nums">{call.costMicros === null ? 'Unavailable' : usd(call.costMicros)}</td>
                            </tr>)}</tbody>
                        </table></div>
                    </details>}
                    <p className="text-[11px] text-text-secondary">
                        AI spend sums Nucleas&apos;s recorded call costs this month (UTC), generally estimated from reported tokens and model rates. It is not a live provider billing statement. The budget ledger is internal accounting and can differ while runs are in flight.
                    </p>
                </>
            ) : null}
        </div>
    );
}
