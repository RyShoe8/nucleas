'use client';
import ErrorMessage from '@/components/os/errors/ErrorMessage';

import { useCallback, useEffect, useState } from 'react';
import { dollarsToMicros, microsToDollars } from '@/lib/ai/settingsSchema';
import ProviderBalances from './ProviderBalances';
import OperatorVisionSettings from './OperatorVisionSettings';
import WorkReliabilityReport from './WorkReliabilityReport';
import BudgetReservations from './BudgetReservations';

const DEFAULT_ITEM_CAP_MICROS = 2_000_000;
type View = {
    settings: { revision: number; value: { limitMicros: number | null; paused: boolean; itemCapMicros?: number | null } };
    /** The most the platform allows this organization in a month. */
    voice?: {attempts:number; completed:number; audioSeconds:number; costMicros:number; unknownCosts:number};
    ceilingMicros: number;
    effectiveLimitMicros: number;
    usage: { period: string; spentMicros: number; reservedMicros: number; remainingMicros: number };
};
const usd = (micros: number) => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(micros / 1_000_000);

/** An organization's two spending limits: its monthly budget, and the cap on any single piece of work. */
export default function AiBudgetsModule() {
    const [view, setView] = useState<View | null>(null);
    const [monthly, setMonthly] = useState('');
    const [item, setItem] = useState('');
    const [error, setError] = useState('');
    const [message, setMessage] = useState('');
    const [busy, setBusy] = useState(false);

    const show = (next: View) => {
        setView(next);
        setMonthly(microsToDollars(next.settings.value.limitMicros ?? next.effectiveLimitMicros));
        setItem(microsToDollars(next.settings.value.itemCapMicros ?? DEFAULT_ITEM_CAP_MICROS));
    };
    const load = useCallback(async () => {
        setError('');
        try {
            const res = await fetch('/api/ai/budgets', { cache: 'no-store' });
            const body = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(res.status === 403 ? 'An organization manager or administrator sets these limits.' : body.error ?? `Unable to load budgets (${res.status}).`);
            show(body as View);
        } catch (err) { setError(err instanceof Error ? err.message : 'Unable to load budgets.'); }
    }, []);
    useEffect(() => { void load(); }, [load]);

    const save = async (event: React.FormEvent) => {
        event.preventDefault();
        if (!view || busy) return;
        setBusy(true); setError(''); setMessage('');
        try {
            const limitMicros = dollarsToMicros(monthly);
            const itemCapMicros = dollarsToMicros(item);
            if (itemCapMicros <= 0) throw new Error('Set a cap above $0 for a single piece of work.');
            if (itemCapMicros > limitMicros) throw new Error('The cap on a single piece of work cannot be more than the monthly budget.');
            // The platform keeps its own ceiling above every organization. An administrator raising the budget past it
            // raises that ceiling too, so there is one number to set; anyone else is told who can.
            if (limitMicros > view.ceilingMicros) {
                const current = await fetch('/api/admin/ai', { cache: 'no-store' });
                const platform = (await current.json().catch(() => ({}))) as { settings?: { revision: number; value: Record<string, unknown> }; error?: string };
                if (!current.ok || !platform.settings) throw new Error(`Your organization is limited to ${usd(view.ceilingMicros)} a month. A platform administrator can raise that.`);
                const raised = await fetch('/api/admin/ai', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ revision: platform.settings.revision, value: { ...platform.settings.value, organizationLimitMicros: limitMicros, projectLimitMicros: limitMicros } }) });
                if (!raised.ok) throw new Error(((await raised.json().catch(() => ({}))) as { error?: string }).error ?? `Could not raise the monthly limit (${raised.status}).`);
            }
            const res = await fetch('/api/ai/budgets', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ revision: view.settings.revision, value: { limitMicros, itemCapMicros, paused: view.settings.value.paused } }) });
            const body = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(body.error ?? `Unable to save budgets (${res.status}).`);
            show(body as View);
            setMessage('Saved. Work that starts from now uses these limits.');
        } catch (err) { setError(err instanceof Error ? err.message : 'Unable to save budgets.'); }
        finally { setBusy(false); }
    };

    return <div className="budget-workspace h-full overflow-y-auto p-5 space-y-5 text-sm text-text-primary">
        <header className="directory-heading"><div><h2>AI budgets</h2><p>Set spending limits, check available credit, and manage balance alerts.</p></div></header>
        {error ? <div  className="space-y-2 text-red-400"><ErrorMessage>{error}</ErrorMessage><button type="button" className="ui-button" disabled={busy} onClick={() => void load()}>Reload budgets</button></div> : null}
        {message ? <p role="status" className="text-emerald-300">{message}</p> : null}
        {!view && !error ? <p>Loading budgets…</p> : null}
        {view ? <>
            <div className="budget-summary rounded-2xl border border-border p-5">
                <p className="text-xs text-text-secondary">Spent in {view.usage.period}</p>
                <p className="text-xl font-semibold tabular-nums">{usd(view.usage.spentMicros)} <span className="text-sm font-normal text-text-secondary">of {usd(view.effectiveLimitMicros)}</span></p>
                <div className="mt-2 h-2 overflow-hidden rounded-full bg-background-elevated" role="img" aria-label={`${usd(view.usage.spentMicros)} of ${usd(view.effectiveLimitMicros)} spent`}><div className={`h-full ${view.usage.remainingMicros <= 0 ? 'bg-red-400' : 'bg-primary'}`} style={{ width: `${Math.min(100, view.effectiveLimitMicros ? (view.usage.spentMicros / view.effectiveLimitMicros) * 100 : 0)}%` }} /></div>
                <p className="mt-1 text-xs text-text-secondary">{usd(view.usage.remainingMicros)} left{view.usage.reservedMicros ? ` · ${usd(view.usage.reservedMicros)} reserved or awaiting cost confirmation` : ''}</p>
            </div>
            <WorkReliabilityReport />
            <OperatorVisionSettings />
            <BudgetReservations onReconciled={async () => {
                const response = await fetch('/api/ai/budgets', { cache: 'no-store' });
                if (!response.ok) throw new Error('Reservation saved. Refresh budgets to update totals.');
                const next = await response.json() as View;
                setView(current => current ? { ...current, usage: next.usage } : next);
            }} />
            <form onSubmit={save} className="budget-limits space-y-4"><h3 className="font-semibold">Spending limits</h3>
                <fieldset disabled={busy} className="space-y-4">
                    <label className="block space-y-1"><span>Monthly budget (USD)</span><span className="block text-xs text-text-secondary">All paid AI work for your organization stops when this is reached, until next month or until you raise it.</span>
                        <input required inputMode="decimal" className="ui-control w-full" value={monthly} onChange={(e) => setMonthly(e.target.value)} /></label>
                    <label className="block space-y-1"><span>Most any single piece of work may spend (USD)</span><span className="block text-xs text-text-secondary">One question, code change or build, including every team member, intern and review inside it. Jobs are not capped here; only the monthly budget stops them. Once reached, no more paid calls start for that piece of work; free models can still finish it.</span>
                        <input required inputMode="decimal" className="ui-control w-full" value={item} onChange={(e) => setItem(e.target.value)} /></label>
                    <p className="text-xs text-text-secondary">Each cost level also has a price ceiling per 1M tokens, set in AI Engine, which decides which models may be chosen.</p>
                    <button type="submit" className="ui-button-primary">{busy ? 'Saving…' : 'Save budgets'}</button>
                </fieldset>
            </form>
            {view.voice ? <section aria-label="Voice usage" className="rounded-xl border border-border bg-background-elevated p-4 space-y-2">
                <h3 className="font-semibold">Voice · this month</h3>
                <div className="flex flex-wrap gap-x-6 gap-y-2 tabular-nums">
                    <strong className="text-xl">${(view.voice.costMicros / 1_000_000).toFixed(4)}</strong>
                    <span>{view.voice.completed} transcribed commands</span>
                    <span>{(view.voice.audioSeconds / 60).toFixed(2)} audio minutes</span>
                </div>
                {view.voice.unknownCosts > 0 ? <p className="text-amber-400">{view.voice.unknownCosts} attempt(s) with cost unavailable or still pending; excluded from this estimate.</p> : null}
                <p className="text-xs text-text-secondary">Whisper transcription estimate from provider-reported duration at $0.006/minute, rounded per request to seconds. Included in the monthly total above. Tracking starts with this update; earlier usage is unavailable.</p>
                <p className="text-xs text-text-secondary">Local wake-word listening and system speech have no API charge. Browser recognition is not billed here. AI answers and follow-up work are recorded separately in AI Spend.</p>
            </section> : null}

        </> : null}
        <ProviderBalances />
    </div>;
}
