'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import SurfaceIcon from './SurfaceIcon';
import ModuleRegistry from '@/lib/os/moduleRegistry';
import { PLACES, TEAM_SPACES } from '@/lib/os/shellNav';
import { TEAM, type TeamRole } from '@/lib/companies/teamRoles';
import { useOsCommandPalette } from './OsCommandPaletteContext';
import styles from './JumpTo.module.css';

interface Target { id: string; label: string; hint: string; run: () => void }
type Open = (moduleId: string, payload?: Record<string, string>) => void;

/**
 * "Jump to anyone or anything": every teammate's desk, every team, every app and every open window, one search away.
 * Ctrl+K (⌘K) opens it anywhere in the workspace.
 */
export default function JumpTo({ open, home, admin, manager, compact=false }: { compact?:boolean; open: Open; home: () => void; admin: boolean; manager: boolean }) {
  const [shown, setShown] = useState(false), [q, setQ] = useState(''), [at, setAt] = useState(0);
  const [mates, setMates] = useState<{ role: TeamRole; name: string }[]>([]);
  const [companies, setCompanies] = useState<{ id: string; name: string; domain?: string }[]>([]);
  const input = useRef<HTMLInputElement>(null);
  const palette = useOsCommandPalette();
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === 'k') { e.preventDefault(); setQ(''); setAt(0); setShown(v => !v); } };
    window.addEventListener('keydown', key); return () => window.removeEventListener('keydown', key);
  }, []);
  useEffect(() => {
    if (!shown) return;
    queueMicrotask(() => input.current?.focus());
    let live = true;
    void fetch('/api/os/teammates').then(r => r.ok ? r.json() : null).then(d => { if (live && d) setMates(d.teammates); }).catch(() => undefined);
    void fetch('/api/os/companies').then(r => r.ok ? r.json() : null).then(d => { if (live && Array.isArray(d?.companies)) setCompanies(d.companies); }).catch(() => undefined);
    return () => { live = false; };
  }, [shown]);
  const targets = useMemo<Target[]>(() => {
    const go = (fn: () => void) => () => { setShown(false); fn(); };
    const allowed = (p: string) => p === 'admin' ? admin : p === 'manager' ? admin || manager : true;
    return [
      ...mates.map(m => ({ id: 'desk:' + m.role, label: m.name, hint: `${TEAM[m.role].name} · desk`, run: go(() => open('desk', { role: m.role })) })),
      { id: 'office', label: 'Office', hint: 'Home', run: go(home) },
      { id: 'needs', label: 'Needs you', hint: 'Everything waiting on you', run: go(() => open('work', { view: 'review' })) },
      ...TEAM_SPACES.map(s => ({ id: 'space:' + s.id, label: s.label, hint: 'Team space', run: go(() => open('team-space', { space: s.id })) })),
      ...ModuleRegistry.list().filter(m => !m.launcherHidden && m.id !== 'office' && allowed(m.permissions)).map(m => ({ id: 'app:' + m.id, label: m.title, hint: 'App', run: go(() => open(m.id)) })),
      ...PLACES.filter(p => admin || p.permission !== 'admin').map(p => ({ id: 'place:' + p.label, label: p.label, hint: p.about, run: go(() => open(p.moduleId, p.payload)) })),
      ...companies.map(c => ({ id: 'company:' + c.id, label: c.name, hint: ['Company', c.domain].filter(Boolean).join(' · '), run: go(() => open('company', { companyId: c.id, companyName: c.name })) })),
      ...companies.map(c => ({ id: 'analytics:' + c.id, label: c.name + ' analytics', hint: [c.domain, 'Traffic, search, audience and revenue'].filter(Boolean).join(' · '), run: go(() => open('company', { companyId: c.id, companyName: c.name, section: 'analytics' })) })),
      ...(admin ? [{ id: 'palette', label: 'Commands', hint: 'Every command · Ctrl+Shift+K', run: go(palette.openCommandPalette) }] : []),
    ];
  }, [mates, companies, admin, manager, open, home, palette.openCommandPalette]);
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const found = targets.filter(t => words.every(w => `${t.label} ${t.hint}`.toLowerCase().includes(w))).slice(0, 12);
  const pick = (t?: Target) => t?.run();
  return <>
    <button type="button" aria-label="Jump to an employee, company or app" title="Jump to… (Ctrl+K)" className={styles.trigger} onClick={() => { setQ(''); setAt(0); setShown(true); }} aria-haspopup="dialog">
      <SurfaceIcon name="search" width={17} height={17} /><span className={styles.label}>{compact?'Jump to…':'Jump to anyone or anything'}</span><kbd>Ctrl K</kbd>
    </button>
    {shown && createPortal(<div className={styles.scrim} onMouseDown={e => { if (e.target === e.currentTarget) setShown(false); }}>
      <div className={styles.box} role="dialog" aria-label="Jump to">
        <input ref={input} value={q} placeholder="Jump to a teammate, company or place" aria-label="Jump to" onChange={e => { setQ(e.target.value); setAt(0); }}
          onKeyDown={e => {
            if (e.key === 'Escape') setShown(false);
            if (e.key === 'ArrowDown') { e.preventDefault(); setAt(n => Math.min(found.length - 1, n + 1)); }
            if (e.key === 'ArrowUp') { e.preventDefault(); setAt(n => Math.max(0, n - 1)); }
            if (e.key === 'Enter') { e.preventDefault(); pick(found[at]); }
          }} />
        <ul role="listbox" aria-label="Results">{found.map((t, n) => <li key={t.id}><button type="button" role="option" aria-selected={n === at} onMouseEnter={() => setAt(n)} onClick={() => pick(t)}><strong>{t.label}</strong><small>{t.hint}</small></button></li>)}
          {!found.length && <li className={styles.none}>Nothing matches “{q}”.</li>}</ul>
      </div>
    </div>, document.body)}
  </>;
}
