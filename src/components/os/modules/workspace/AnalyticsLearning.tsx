'use client';
import { useEffect, useState } from 'react';
import { NAVIGATION_METRICS } from '@/lib/os/navigationCatalog';
type Preference = { id: string; phrase: string; section: string; metric?: string };
export default function AnalyticsLearning({ companyId, metric }: { companyId: string; metric?: string | null }) {
    const [rows, setRows] = useState<Preference[]>([]), [phrase, setPhrase] = useState(''), [selected, setSelected] = useState(metric ?? 'contacts_total'), [busy, setBusy] = useState(false), [message, setMessage] = useState('');
    const endpoint = `/api/os/companies/${companyId}/navigation-preferences`;
    useEffect(() => { let stopped = false; void fetch(endpoint).then(async r => { if (!r.ok) throw Error('Could not load saved preferences.'); return r.json(); }).then(b => { if (!stopped) setRows(b.preferences); }).catch(() => { if (!stopped) setMessage('Could not load saved preferences.'); }); return () => { stopped = true; }; }, [endpoint]);
    const change = async (id?: string) => {
        setBusy(true); setMessage('');
        try {
            const response = await fetch(id ? `${endpoint}?preference=${id}` : endpoint, id ? { method: 'DELETE' } : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ phrase, section: 'analytics', metric: selected }) });
            const body = await response.json(); if (!response.ok) throw Error(body.error);
            const read = await fetch(endpoint); if (!read.ok) throw Error('Saved, but could not reload preferences.'); setRows((await read.json()).preferences); setPhrase(''); setMessage(id ? 'Preference forgotten.' : 'Preference saved for your future spoken and typed navigation requests.');
        } catch (e) { setMessage(e instanceof Error ? e.message : 'Could not save preference.'); } finally { setBusy(false); }
    };
    return <details className="rounded-xl border border-border p-4 text-sm"><summary className="cursor-pointer font-medium">Teach Nucleas how you navigate</summary><div className="mt-3 space-y-3">
        <p className="text-xs text-text-secondary">Save an explicit correction for your account and this company. You can also say: “Remember, when I say subscribers for this company, open email contacts.” This guides navigation; it does not change what a metric means, train model weights or record audio in the background.</p>
        <form className="flex flex-wrap items-end gap-2" onSubmit={e => { e.preventDefault(); void change(); }}>
            <label className="min-w-40 flex-1 text-xs">When I ask about<input className="ui-control mt-1 w-full" placeholder="e.g. our mailing audience" value={phrase} maxLength={300} onChange={e => setPhrase(e.target.value)} required minLength={2} /></label>
            <label className="min-w-40 flex-1 text-xs">Open this metric<select className="ui-control mt-1 w-full" value={selected} onChange={e => setSelected(e.target.value)}>{NAVIGATION_METRICS.map(m => <option key={m.key} value={m.key}>{m.label} · {m.provider}</option>)}</select></label>
            <button className="ui-button-primary" disabled={busy || phrase.trim().length < 2}>Save correction</button>
        </form>
        {message && <p role="status" className="text-xs text-text-secondary">{message}</p>}
        {rows.map(p => <div key={p.id} className="flex items-center justify-between gap-2 border-t border-border pt-2 text-xs"><span>“{p.phrase}” → {NAVIGATION_METRICS.find(m => m.key === p.metric)?.label ?? p.section}</span><button className="ui-button" disabled={busy} onClick={() => void change(p.id)}>Forget</button></div>)}
    </div></details>;
}
