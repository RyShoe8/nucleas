'use client';
import ErrorMessage from '@/components/os/errors/ErrorMessage';
import { useEffect, useState } from 'react';
import SurfaceIcon from '../../shell/SurfaceIcon';
type Run = { id: string; status: string; dryRun: boolean; startedAt: string; summary: string };
export default function RunHistory({ jobId, updatedAt, onOpen }: { jobId: string; updatedAt: string; onOpen: (id: string) => Promise<void> }) {
    const [rows, setRows] = useState<Run[]>([]), [next, setNext] = useState<string | null>(null), [busy, setBusy] = useState(false), [error, setError] = useState('');
    const [loading, setLoading] = useState(true);
    useEffect(() => {
        const c = new AbortController();
        setLoading(true);
        void fetch(`/api/os/jobs/${jobId}/runs`, { signal: c.signal, cache: 'no-store' }).then(async r => { const b = await r.json(); if (!r.ok) throw Error(b.error); return b; }).then(b => { if (!c.signal.aborted) { setRows(b.runs); setNext(b.next); setError(''); } }).catch(e => { if (!c.signal.aborted) setError(e.message); }).finally(() => { if (!c.signal.aborted) setLoading(false); });
        return () => c.abort();
    }, [jobId, updatedAt]);
    const older = async () => {
        setBusy(true); setError('');
        try { const res = await fetch(`/api/os/jobs/${jobId}/runs?before=${next}`); const b = await res.json(); if (!res.ok) throw Error(b.error); setRows(old => [...old, ...b.runs.filter((r: Run) => !old.some(o => o.id === r.id))]); setNext(b.next); }
        catch(e) { setError((e as Error).message); } finally { setBusy(false); }
    };
    return <section className="run-timeline space-y-3" aria-label="Run history" aria-busy={loading || busy}>
        <header><h3 className="font-semibold">Run history</h3><p className="text-sm text-text-secondary">Open a run to see its result, evidence and decisions.</p></header>
        {error && <ErrorMessage>{error}</ErrorMessage>}
        {loading && !rows.length && <p role="status" className="text-sm text-text-secondary">Loading runs…</p>}
        {!loading && !error && !rows.length && <p className="surface-empty">No runs yet. Results will appear here after this work starts.</p>}
        <ul className="space-y-2">{rows.map(r => <li key={r.id}>
            <button disabled={busy} className="run-history-row" onClick={async () => { setBusy(true); setError(''); try { await onOpen(r.id); } catch(e) { setError((e as Error).message); } finally { setBusy(false); } }}>
                <span className="surface-icon"><SurfaceIcon name="recent" width={18}/></span>
                <span className="min-w-0 flex-1"><span className="run-history-meta"><time dateTime={r.startedAt}>{new Date(r.startedAt).toLocaleString()}</time><span className="run-status" data-status={r.status}>{r.status.replaceAll('_', ' ')}</span>{r.dryRun && <span>Sample</span>}</span><span className="run-history-summary">{r.summary || 'Open this run for details.'}</span></span>
                <SurfaceIcon name="chevron" width={18}/>
            </button>
        </li>)}</ul>
        {next && <button className="ui-button" disabled={busy || loading} onClick={() => void older()}>{busy ? 'Loading…' : 'Older runs'}</button>}
    </section>;
}
