'use client';
import { useEffect, useState } from 'react';
import SurfaceIcon, { type SurfaceIconName } from './SurfaceIcon';
import { TEAM_SPACES, type NavKey } from '@/lib/os/shellNav';
import styles from './ShellNav.module.css';

export type Go = { home: () => void; open: (moduleId: string, payload?: Record<string, string>) => void; ask: () => void };
export interface WorkingNow { id: string; title: string; companyName: string | null; open: { window: string; payload?: Record<string, string> } }

/** Presence stream: what the AI teammates are doing right now. Tapping one opens it. */
function Working({ items, go }: { items: WorkingNow[]; go: Go }) {
  if (!items.length) return null;
  return <div className={styles.working} aria-label="Working now"><p className={styles.heading}><span className={styles.pulse} aria-hidden />Working now</p>
    {items.slice(0, 3).map(i => <button key={i.id} type="button" className={styles.workingItem} onClick={() => go.open(i.open.window, i.open.payload)}><span>{i.title}</span>{i.companyName && <small>{i.companyName}</small>}</button>)}
    {items.length > 3 && <button type="button" className={styles.workingItem} onClick={() => go.open('work')}><small>{items.length - 3} more in Work</small></button>}
  </div>;
}
type Entry = { key: Exclude<NavKey, null>; label: string; icon: SurfaceIconName; color?: string; run: (go: Go) => void };

/** The four starting points, in the same order as the desktop bar. */
const main: Entry[] = [
  { key: 'needs', label: 'Needs you', icon: 'needs', run: go => go.open('work', { view: 'review' }) },
  { key: 'office', label: 'Office', icon: 'overview', run: go => go.home() },
  { key: 'comms', label: 'Comms', icon: 'comms', run: go => go.open('comms') },
  { key: 'ask', label: 'Ask', icon: 'ask', run: go => go.ask() },
];
const organization = (admin: boolean): Entry[] => [
  { key: 'companies', label: 'Companies', icon: 'companies', run: go => go.open('company') },
  { key: 'tools', label: 'Tools', icon: 'tools', run: go => go.open('tools') },
  ...(admin ? [{ key: 'settings', label: 'Settings', icon: 'settings', run: go => go.open('settings') } as Entry] : []),
];
const teams: Entry[] = TEAM_SPACES.map(s => ({ key: `team:${s.id}` as const, label: s.label, icon: s.id as SurfaceIconName, color: s.color, run: (go: Go) => go.open('team-space', { space: s.id }) }));

function Item({ entry, current, count, go, compact = false }: { entry: Entry; current: NavKey; count?: number; go: Go; compact?: boolean }) {
  return <button type="button" className={styles.item} aria-current={current === entry.key ? 'page' : undefined} onClick={() => entry.run(go)} title={entry.label}>
    <span className={styles.icon} data-team={entry.color ? '1' : undefined} style={entry.color ? { background: entry.color } : undefined}><SurfaceIcon name={entry.icon} width={compact ? 22 : 20} height={compact ? 22 : 20} />{count ? <b className={styles.badge} aria-label={`${count} waiting`}>{count > 99 ? '99+' : count}</b> : null}</span>
    <span className={styles.label}>{entry.label}</span>
  </button>;
}

/** Left rail on wider screens: where you are and every team space, one click away. */
export function ShellRail({ current, go, admin, count, working = [], desktopSearch }: { desktopSearch?: React.ReactNode; current: NavKey; go: Go; admin: boolean; count: number; working?: WorkingNow[] }) {
  return <nav className={styles.rail} data-desktop={desktopSearch?true:undefined} aria-label="Nucleas">
    <button type="button" className={styles.brand} onClick={go.home} aria-label="Nucleas home">nucleas<span>.</span></button>
    {desktopSearch}
    {main.map(e => <Item key={e.key} entry={e} current={current} go={go} count={e.key === 'needs' ? count : undefined} />)}
    <p className={styles.heading}>Teams</p>
    {teams.map(t => <Item key={t.key} entry={t} current={current} go={go} />)}
    <p className={styles.heading}>Organization</p>
    {organization(admin).map(e => <Item key={e.key} entry={e} current={current} go={go} />)}
    <Working items={working} go={go} />
  </nav>;
}

/** Bottom tabs on phones: the same four starting points, and More for the teams and everything below them. */
export function PhoneTabs({ current, go, admin, count, working = [] }: { current: NavKey; go: Go; admin: boolean; count: number; working?: WorkingNow[] }) {
  const [sheet, setSheet] = useState(false);
  useEffect(() => {
    if (!sheet) return;
    const close = (e: KeyboardEvent) => { if (e.key === 'Escape') setSheet(false); };
    window.addEventListener('keydown', close); return () => window.removeEventListener('keydown', close);
  }, [sheet]);
  const inMore = current !== null && !main.some(e => e.key === current);
  const pick = (run: (go: Go) => void) => { setSheet(false); run(go); };
  return <>
    {sheet && <div className={styles.scrim} onClick={() => setSheet(false)} />}
    {sheet && <div className={styles.sheet} role="dialog" aria-label="More">
      <Working items={working} go={{ ...go, open: (m, p) => { setSheet(false); go.open(m, p); } }} />
      {[...teams, ...organization(admin)]
        .map(e => <button type="button" key={e.key} className={styles.sheetItem} aria-current={current === e.key ? 'page' : undefined} onClick={() => pick(e.run)}><SurfaceIcon name={e.icon} width={22} height={22} />{e.label}</button>)}
    </div>}
    <nav className={styles.tabs} aria-label="Nucleas">
      {main.map(e => <Item key={e.key} entry={e} current={current} go={go} count={e.key === 'needs' ? count : undefined} compact />)}
      <button type="button" className={styles.item} aria-current={inMore ? 'page' : undefined} aria-expanded={sheet} onClick={() => setSheet(open => !open)}><span className={styles.icon}><SurfaceIcon name="more" width={22} height={22} /></span><span className={styles.label}>More</span></button>
    </nav>
  </>;
}
