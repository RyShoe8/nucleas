'use client';
import ErrorMessage from '@/components/os/errors/ErrorMessage';
import { useEffect, useState } from 'react';
type Run = { id: string; status: string; dryRun: boolean; startedAt: string; summary: string };
export default function RunHistory({ jobId, updatedAt, onOpen }: { jobId: string; updatedAt: string; onOpen: (id: string) => Promise<void> }) {
    const [rows, setRows] = useState<Run[]>([]), [next, setNext] = useState<string | null>(null), [busy, setBusy] = useState(false), [error, setError] = useState('');
    useEffect(() => {
        const c = new AbortController();
        void fetch(`/api/os/jobs/${jobId}/runs`, { signal: c.signal, cache: 'no-store' }).then(async r => { const b = await r.json(); if (!r.ok) throw Error(b.error); return b; }).then(b => { if (!c.signal.aborted) { setRows(b.runs); setNext(b.next); setError(''); } }).catch(e => { if (!c.signal.aborted) setError(e.message); });
        return () => c.abort();
    }, [jobId, updatedAt]);
    const older = async () => {
        setBusy(true); setError('');
        try { const res = await fetch(`/api/os/jobs/${jobId}/runs?before=${next}`); const b = await res.json(); if (!res.ok) throw Error(b.error); setRows(old => [...old, ...b.runs.filter((r: Run) => !old.some(o => o.id === r.id))]); setNext(b.next); }
        catch(e) { setError((e as Error).message); } finally { setBusy(false); }
    };
    return <section className="space-y-3" aria-label="Run history"><h3 className="font-medium">Run history</h3>{error && <ErrorMessage>{error}</ErrorMessage>}<ul className="divide-y divide-border rounded-lg border border-border">{rows.map(r => <li key={r.id}><button disabled={busy} className="flex min-h-11 w-full flex-wrap items-start gap-2 p-3 text-left text-sm hover:bg-background-card" onClick={async () => { setBusy(true); setError(''); try { await onOpen(r.id); } catch(e) { setError((e as Error).message); } finally { setBusy(false); } }}><time className="shrink-0 text-text-secondary">{new Date(r.startedAt).toLocaleString()}</time><span className="min-w-0 flex-1 break-words">{r.dryRun ? 'Sample · ' : ''}{r.summary}</span><span className="text-primary">{r.status.replaceAll('_', ' ')} →</span></button></li>)}</ul>{next && <button className="ui-button" disabled={busy} onClick={() => void older()}>{busy ? 'Loading…' : 'Older runs'}</button>}</section>;
}
