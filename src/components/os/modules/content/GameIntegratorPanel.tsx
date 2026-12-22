'use client';
import ErrorMessage from '@/components/os/errors/ErrorMessage';
import { useCallback, useEffect, useState } from 'react';
import { useOsCompanies } from '../CompaniesModule';

type View = {
    settings: { enabled: boolean; capMicros: number; origin: string | null; lastCheckedAt: string | null };
    runs: { id: string; slug: string | null; outcome: 'done' | 'failed'; costMicros: number; summary: string; error: string | null; finishedAt: string }[];
    requirements: string[];
    canManage: boolean;
};

const dollars = (micros: number) => `$${(micros / 1_000_000).toFixed(2)}`;

/** Turns on the Game integrator for a games website and shows what each run did and spent. */
export default function GameIntegratorPanel({ initialCompanyId }: { initialCompanyId?: string }) {
    const { companies, error: companyError } = useOsCompanies();
    const [selected, setSelected] = useState(initialCompanyId ?? '');
    const companyId = selected || (companies?.length === 1 ? companies[0].id : '');
    const [data, setData] = useState<View | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const [reload, setReload] = useState(0);
    const refresh = useCallback(() => setReload(value => value + 1), []);
    // Server builds use the Building auto-confirm setting of the same company.
    const [autoConfirm, setAutoConfirm] = useState<{ companyId: string; on: boolean; canManage: boolean } | null>(null);
    useEffect(() => {
        if (!companyId) return;
        let cancelled = false;
        void fetch(`/api/os/builds/settings?companyId=${companyId}`, { cache: 'no-store' })
            .then(response => (response.ok ? response.json() : null))
            .then((body: { autoConfirm?: boolean; canManage?: boolean } | null) => {
                if (!cancelled && body) setAutoConfirm({ companyId, on: body.autoConfirm === true, canManage: body.canManage === true });
            }).catch(() => {});
        return () => { cancelled = true; };
    }, [companyId]);
    const toggleAutoConfirm = async (on: boolean) => {
        setError(null);
        const response = await fetch('/api/os/builds/settings', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ companyId, autoConfirm: on }) });
        if (response.ok) setAutoConfirm(previous => (previous ? { ...previous, on } : previous));
        else setError(((await response.json().catch(() => ({}))) as { error?: string }).error ?? 'Could not save auto-confirm.');
    };
    useEffect(() => {
        if (!companyId) return;
        let cancelled = false;
        void fetch(`/api/os/content/game-integrator?companyId=${companyId}`, { cache: 'no-store' })
            .then(async response => {
                const body = await response.json();
                if (!response.ok) throw new Error(body.error ?? 'Could not load the Game integrator.');
                if (!cancelled) { setData(body); setError(null); }
            }).catch(problem => { if (!cancelled) setError(problem instanceof Error ? problem.message : 'Could not load the Game integrator.'); });
        return () => { cancelled = true; };
    }, [companyId, reload]);
    const act = async (action: 'enable' | 'disable' | 'run_now') => {
        setBusy(true); setError(null);
        try {
            const response = await fetch('/api/os/content/game-integrator', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ companyId, action }) });
            const body = await response.json();
            if (!response.ok) throw new Error(body.error ?? 'The change could not be saved.');
            refresh();
        } catch (problem) { setError(problem instanceof Error ? problem.message : 'The change could not be saved.'); }
        finally { setBusy(false); }
    };
    return <div className="space-y-4 p-4">
        <header className="space-y-2">
            <h2 className="text-base font-semibold">Game integrator</h2>
            <p className="text-sm text-text-secondary">When a game is added on the website, Nucleas researches it, wires it into every system the site has, writes its page in the company Voice and hands it back for testing. It never publishes. Each game has a {data ? dollars(data.settings.capMicros) : '$5.00'} model budget.</p>
            <label className="block text-xs text-text-secondary">Company
                <select aria-label="Game integrator company" className="ui-control mt-1 block w-full sm:max-w-xs" value={companyId} onChange={event => { setSelected(event.target.value); setData(null); }} disabled={busy}>
                    <option value="">Choose a company…</option>
                    {(companies ?? []).map(entry => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
                </select>
            </label>
        </header>
        {error || companyError ? <ErrorMessage className="text-sm text-red-400">{error ?? companyError}</ErrorMessage> : null}
        {!companyId ? null : !data ? <p role="status" className="text-sm text-text-secondary">Loading…</p> : <>
            {data.requirements.length ? <ul className="ui-card list-disc space-y-1 p-4 pl-8 text-xs text-text-secondary">{data.requirements.map(r => <li key={r}>{r}</li>)}</ul> : null}
            <div className="ui-card flex flex-wrap items-center gap-3 p-4">
                <span className="text-sm">{data.settings.enabled ? `On for ${data.settings.origin}` : 'Off'}</span>
                {data.canManage ? data.settings.enabled
                    ? <><button type="button" className="ui-button-primary" disabled={busy} onClick={() => void act('run_now')}>{busy ? 'Working…' : 'Run the next game now'}</button><button type="button" className="ui-button" disabled={busy} onClick={() => void act('disable')}>Turn off</button></>
                    : <button type="button" className="ui-button-primary" disabled={busy || data.requirements.length > 0} onClick={() => void act('enable')}>Turn on</button>
                    : <span className="text-xs text-text-secondary">A manager can turn this on.</span>}
                {data.settings.lastCheckedAt ? <span className="text-xs text-text-secondary">Last checked {new Date(data.settings.lastCheckedAt).toLocaleString()}</span> : null}
            </div>
            {autoConfirm?.companyId === companyId ? <label className="ui-card flex items-start gap-3 p-4 text-sm">
                <input type="checkbox" className="mt-1" checked={autoConfirm.on} disabled={!autoConfirm.canManage} onChange={event => void toggleAutoConfirm(event.target.checked)} />
                <span><span className="font-medium">Auto-confirm game server builds</span><span className="block text-xs text-text-secondary">Approves the server recipe plan, opens the pull request and merges it once GitHub shows every check green. A red check or a conflict comes back to you. This is the same switch as Auto-confirm in Engineering, under Code changes.</span></span>
            </label> : null}
            {data.runs.length ? <ul className="space-y-2">{data.runs.map(run => <li key={run.id} className="ui-card space-y-1 p-3 text-sm">
                <div className="flex flex-wrap justify-between gap-2"><span className="font-medium">{run.slug ?? 'New game'}</span><span className="text-xs text-text-secondary">{run.outcome === 'done' ? 'Done' : 'Failed'} · {dollars(run.costMicros)} · {new Date(run.finishedAt).toLocaleString()}</span></div>
                {run.error ? <p className="text-xs text-red-400">{run.error}</p> : null}
                <p className="text-xs text-text-secondary">{run.summary}</p>
            </li>)}</ul> : <p className="text-sm text-text-secondary">No games integrated yet.</p>}
        </>}
    </div>;
}
