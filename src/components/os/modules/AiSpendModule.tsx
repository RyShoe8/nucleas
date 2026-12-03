'use client';

import { tokenDetail, tokenLabel } from '@/lib/ai/tokenLabel';
import { useWindowManager } from '@/hooks/os/useWindowManager';

import type { PendingHold } from '@/lib/ai/pendingHolds';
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
    pendingHolds: PendingHold[];
    period: string;
    budget: { limitMicros: number | null; spentMicros: number; reservedMicros: number };
    totals: { costMicros: number; runs: number; unknownCostRuns: number; inputTokens: number; outputTokens: number };
    byDay: { date: string; costMicros: number; runs: number }[];
    bySource: Row[];
    byJob?: { key: string; label: string; detail?: string; costMicros: number; runs: number }[];
    byModel: Row[];
    byUser: Row[];
    search: { braveQueries: number; googleQueries: number; estimatedMicros: number };
}

function HoldCard({ hold, onSaved }: { hold: PendingHold; onSaved: () => void }) {
    const [editing, setEditing] = useState(false);
    const [actualUsd, setActualUsd] = useState('');
    const [reason, setReason] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const save = async (event: React.FormEvent) => {
        event.preventDefault(); setBusy(true); setError('');
        try {
            const res = await fetch('/api/os/ai-spend', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ runId: hold.runId, actualUsd, reason }) });
            const body = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(body.error ?? `Failed (${res.status})`);
            onSaved();
        } catch (err) { setError(err instanceof Error ? err.message : 'Unable to reconcile hold.'); }
        finally { setBusy(false); }
    };
    return <li className="ui-card space-y-2 p-3 text-xs">
        <div className="flex justify-between gap-2"><strong className="break-all">{hold.model}</strong><span>{usd(hold.amountMicros)} held</span></div>
        <p>{new Date(hold.createdAt).toLocaleString()} · {hold.status}</p>
        <p>{hold.source} · {hold.person}</p>
        <p className="break-all text-text-secondary">Run {hold.runId}</p>
        <p className="whitespace-pre-wrap break-words">{hold.reason}</p>
        {hold.canReconcile ? <button type="button" className="ui-button" onClick={() => setEditing(!editing)}>Reconcile confirmed cost</button> : <p className="text-text-secondary">Active or missing runs cannot be reconciled here.</p>}
        {editing ? <form onSubmit={save} className="space-y-2">
            <p>Check the provider usage record first. Enter 0 only when you have verified there was no billable work. Saving releases the hold and records the confirmed cost across both budget scopes.</p>
            <label className="block">Confirmed cost (USD)<input required inputMode="decimal" value={actualUsd} onChange={(e) => setActualUsd(e.target.value)} className="ui-control w-full" /></label>
            <label className="block">Evidence or reason<textarea required minLength={10} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} className="ui-control w-full" placeholder="Provider usage reference, or evidence that the request was rejected before inference" /></label>
            <button type="submit" className="ui-button-primary" disabled={busy}>{busy ? 'Saving…' : 'Save confirmed cost and release hold'}</button>
        </form> : null}
        {error ? <p role="alert" className="text-red-400">{error}</p> : null}
    </li>;
}

function usd(micros: number): string {
    const dollars = micros / 1_000_000;
    return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: dollars < 10 ? 2 : 0, maximumFractionDigits: dollars < 10 ? 2 : 0 }).format(dollars);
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
        <div className="rounded-md border border-border p-2.5 min-w-0">
            <div className="text-[11px] text-text-secondary truncate">{label}</div>
            <div className="text-lg font-semibold tabular-nums leading-tight">{value}</div>
            {hint ? <div className="text-[10px] text-text-secondary">{hint}</div> : null}
        </div>
    );
}

function DailyBars({ days, period }: { days: Spend['byDay']; period: string }) {
    const [y, m] = period.split('-').map(Number);
    const count = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const byDate = new Map(days.map((d) => [d.date, d]));
    const series = Array.from({ length: count }, (_, i) => {
        const date = `${period}-${String(i + 1).padStart(2, '0')}`;
        return { date, costMicros: byDate.get(date)?.costMicros ?? 0, runs: byDate.get(date)?.runs ?? 0 };
    });
    const max = Math.max(...series.map((s) => s.costMicros), 1);
    const today = new Date().toISOString().slice(0, 10);
    const monthName = new Date(Date.UTC(y, m - 1, 1)).toLocaleString('en-US', { month: 'short', timeZone: 'UTC' });
    // Label a readable subset of days so the axis never crowds.
    const labelled = new Set([1, 5, 10, 15, 20, 25, count]);

    return (
        <div role="img" aria-label={`AI spend per day in ${monthName}; highest day ${usd(max)}`}>
            <div className="flex gap-2">
                {/* Scale */}
                <div className="flex flex-col justify-between text-[10px] text-text-secondary tabular-nums text-right w-12 flex-shrink-0 h-28">
                    <span>{usd(max)}</span>
                    <span>{usd(max / 2)}</span>
                    <span>$0</span>
                </div>
                {/* Bars */}
                <div className="relative flex-1 h-28 border-l border-b border-border">
                    <div className="absolute inset-x-0 top-0 border-t border-dashed border-border/60" aria-hidden />
                    <div className="absolute inset-x-0 top-1/2 border-t border-dashed border-border/60" aria-hidden />
                    <div className="absolute inset-0 flex items-end gap-px px-px">
                        {series.map((s) => (
                            <div
                                key={s.date}
                                className="flex-1 h-full flex items-end group"
                                title={`${monthName} ${Number(s.date.slice(8))}: ${usd(s.costMicros)} · ${s.runs} run${s.runs === 1 ? '' : 's'}`}
                            >
                                <div
                                    className={`w-full rounded-t-sm ${s.date === today ? 'bg-primary' : 'bg-primary/70'} group-hover:bg-primary`}
                                    style={{ height: s.costMicros > 0 ? `${Math.max(2, (s.costMicros / max) * 100)}%` : 0 }}
                                />
                            </div>
                        ))}
                    </div>
                </div>
            </div>
            {/* Day axis */}
            <div className="flex gap-2 mt-1">
                <div className="w-12 flex-shrink-0" />
                <div className="flex-1 flex gap-px px-px">
                    {series.map((s, i) => (
                        <div key={s.date} className={`flex-1 text-center text-[10px] tabular-nums ${s.date === today ? 'text-text-primary font-semibold' : 'text-text-secondary'}`}>
                            {labelled.has(i + 1) ? i + 1 : ''}
                        </div>
                    ))}
                </div>
            </div>
            <div className="text-[10px] text-text-secondary text-center mt-0.5">{monthName} (UTC)</div>
        </div>
    );
}

function Breakdown({ title, rows, total, noTokens = false }: { title: string; rows: Row[]; total: number; /** Rows priced from recorded costs, without token counts. */ noTokens?: boolean }) {
    if (rows.length === 0) return null;
    return (
        <section>
            <h3 className="text-[11px] uppercase tracking-wider text-text-secondary mb-1">{title}</h3>
            <div className="overflow-x-auto"><table className="w-full text-sm">
                <tbody>
                    {rows.slice(0, 12).map((r) => (
                        <tr key={r.key} className="border-t border-border">
                            <td className="py-1.5 pr-2">
                                <div className="truncate max-w-[260px]">{r.label}</div>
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
        void (async () => {
            const res = await fetch(`/api/os/ai-spend?month=${period}`, { cache: 'no-store' });
            const body = (await res.json().catch(() => null)) as (Spend & { error?: string }) | null;
            if (cancelled) return;
            if (!res.ok || !body) {
                setError(body?.error ?? `Failed (${res.status})`);
                setData(null);
            } else {
                setError(null);
                setData(body);
            }
        })();
        return () => {
            cancelled = true;
        };
    }, [period, reloadKey]);

    return (
        <div className="h-full overflow-y-auto p-4 space-y-4 text-text-primary">
            <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-semibold">AI spend · whole organization</h2>
                    {!embedded && <button type="button" className="ui-button" onClick={() => wm.open('ai-budgets')}>Budgets</button>}
                <select value={period} onChange={(e) => setPeriod(e.target.value)} className="h-7 px-2 rounded border border-border bg-background-elevated text-xs" aria-label="Month">
                    {months.map((m) => (
                        <option key={m} value={m}>
                            {monthLabel(m)}
                        </option>
                    ))}
                </select>
            </div>

            {error ? <p className="text-sm text-red-400">{error}</p> : null}
            {!data && !error ? <p className="text-sm text-text-secondary">Loading…</p> : null}

            {data ? (
                <>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                        <Tile label="AI spend" value={usd(data.totals.costMicros)} hint={`${nf.format(data.totals.runs)} runs`} />
                        <Tile
                            label="Budget ledger"
                            value={usd(data.budget.spentMicros)}
                            hint={`${data.budget.reservedMicros ? `${usd(data.budget.reservedMicros)} reserved · ` : ''}${data.budget.limitMicros ? `limit ${usd(data.budget.limitMicros)}` : 'no limit set'}`}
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

                    <section className="space-y-2">
                        <div className="flex justify-between gap-2"><h3 className="text-sm font-semibold">Pending holds · {data.pendingHolds?.length ?? 0}</h3><button type="button" className="ui-button" onClick={() => setReloadKey((n) => n + 1)}>Refresh</button></div>
                        <p className="text-xs text-text-secondary">Each hold below reduces your available budget. These are unconfirmed costs, not confirmed provider charges. Project holds mirror the organization hold and are counted once here.</p>
                        {data.pendingHolds?.length ? <ul className="space-y-2">{data.pendingHolds.map((hold) => <HoldCard key={hold.runId} hold={hold} onSaved={() => setReloadKey((n) => n + 1)} />)}</ul> : <p className="text-xs">No pending holds recorded for this month.</p>}
                    </section>
                    <section>
                        <h3 className="text-[11px] uppercase tracking-wider text-text-secondary mb-1">Per day</h3>
                        {data.totals.runs ? <DailyBars days={data.byDay} period={data.period} /> : <p className="text-sm text-text-secondary">No AI usage this month.</p>}
                    </section>

                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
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
