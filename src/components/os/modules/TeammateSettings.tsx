'use client';
import { useEffect, useState } from 'react';
import ErrorMessage from '@/components/os/errors/ErrorMessage';

type Mate = { role: string; roleName: string; name: string; remit: string; showBreaks: boolean };

/** One AI teammate per role, shared by every company. Admins can rename them and choose whether breaks show. */
export default function TeammateSettings() {
  const [mates, setMates] = useState<Mate[] | null>(null), [canEdit, setCanEdit] = useState(false), [error, setError] = useState(''), [note, setNote] = useState('');
  const [drafts, setDrafts] = useState<Record<string, string>>({}), [busy, setBusy] = useState('');
  useEffect(() => { let live = true; fetch('/api/os/teammates', { cache: 'no-store' }).then(r => r.ok ? r.json() : Promise.reject()).then(d => { if (live) { setMates(d.teammates); setCanEdit(d.canEdit); } }).catch(() => { if (live) setError('Could not load teammates.'); }); return () => { live = false; }; }, []);
  const save = async (role: string, change: { name?: string; showBreaks?: boolean }) => {
    setBusy(role); setError(''); setNote('');
    try {
      const r = await fetch('/api/os/teammates', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ role, ...change }) });
      const d = await r.json().catch(() => ({})); if (!r.ok) throw Error(d.error || 'Could not save.');
      setMates(old => old?.map(m => m.role === role ? { ...m, ...change } : m) ?? null); setDrafts(d0 => { const { [role]: _drop, ...rest } = d0; return rest; }); setNote('Saved. Everyone sees the change right away.');
      window.dispatchEvent(new Event('nucleas:jobs-changed'));
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not save.'); } finally { setBusy(''); }
  };
  return <div className="p-4 sm:p-6 space-y-4 max-w-3xl">
    <div><h2 className="text-lg font-semibold">Teammates</h2><p className="text-sm text-text-secondary">One AI teammate per role works for every company. Each company keeps its own brief for them (remit, lessons and reviewers) on the company&apos;s Team page.</p></div>
    {error && <ErrorMessage>{error}</ErrorMessage>}{note && <p role="status" className="text-sm text-text-secondary">{note}</p>}
    {!mates && !error ? <p role="status">Loading…</p> : <ul className="grid gap-3 sm:grid-cols-2">{mates?.map(m => { const draft = drafts[m.role] ?? m.name;
      return <li key={m.role} className="ui-card p-4 space-y-3">
        <div><small className="text-text-secondary">{m.roleName}</small>
          {canEdit ? <form className="flex gap-2 mt-1" onSubmit={e => { e.preventDefault(); void save(m.role, { name: draft.trim() }); }}>
            <input className="ui-control flex-1 min-h-11 font-semibold" aria-label={`${m.roleName} teammate name`} value={draft} maxLength={40} disabled={busy === m.role} onChange={e => setDrafts(d => ({ ...d, [m.role]: e.target.value }))} />
            {draft.trim() !== m.name && <button type="submit" className="ui-button-primary min-h-11" disabled={busy === m.role || draft.trim().length < 2}>Rename</button>}
          </form> : <strong className="block text-base">{m.name}</strong>}
        </div>
        <p className="text-xs text-text-secondary line-clamp-3">{m.remit}</p>
        <label className="flex items-center gap-2 min-h-11 text-sm"><input type="checkbox" checked={m.showBreaks} disabled={!canEdit || busy === m.role} onChange={e => void save(m.role, { showBreaks: e.target.checked })} />Show breaks in the office between tasks</label>
      </li>; })}</ul>}
  </div>;
}
