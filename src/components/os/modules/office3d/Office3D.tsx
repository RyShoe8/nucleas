'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useOsAuth } from '@/hooks/os/useOsAuth';
import { usePersonalAttention } from '@/hooks/os/usePersonalAttention';
import { useActivity } from '../jobs/ActivityList';
import { useOsCompanies } from '../CompaniesModule';
import { TEAM_SPACES, type TeamSpaceId } from '@/lib/os/shellNav';
import { useStudio } from './useStudio';
import { buildOfficeData, type OfficeData } from './officeData';
import styles from './Office3D.module.css';
import Customizer from './Customizer';
import PoolPanel from './PoolPanel';
import { setOfficeLeisure } from '@/lib/os/officeFocus';

type Pick = { kind: string; id?: string };
type Agent = { ch: { obj: { position: { x: number; z: number } }; seated: () => boolean }; mode: string; at?: { group?: string } | null };
interface OfficeApi {
  init: (el: HTMLElement, data: OfficeData, hooks: Record<string, unknown>) => boolean;
  dispose: () => void; active: (on: boolean) => void; reset: () => void; shoot: () => void; toggleTV: () => void;
  playPool: (id: string) => void; focus: (x: number, z: number, d: number) => void;
  flyToAgent: (id: string, cb: () => void) => void; flyToXZ: (x: number, z: number, d: number, cb: () => void) => void;
  updateLook: (id: string, look: Record<string, string>) => void;
  project: (fn: (P: (x: number, y: number, z: number) => [number, number, boolean], agents: Record<string, Agent>) => void) => void;
  brand: Record<string, { x: number; z: number }>; rooms?: Record<string, { x: number; z: number }>;
}
declare global { interface Window { Office?: OfficeApi; THREE?: unknown; Rig?: unknown } }

const loaded = new Map<string, Promise<void>>();
function script(src: string, fresh = false) {
  if (!fresh && loaded.has(src)) return loaded.get(src)!;
  const p = new Promise<void>((resolve, reject) => { const s = document.createElement('script'); s.src = src; s.async = false; s.onload = () => resolve(); s.onerror = () => reject(Error(src)); document.head.append(s); });
  if (!fresh) loaded.set(src, p);
  return p;
}
const ACTIVITY: Record<string, string> = { coffee: 'coffee', water: 'water', pool: 'pool', couch: 'gaming', watch: 'watching', visit: 'at a desk', team: 'with the team', showcase: 'at Our work' };

/** Name tags and zone labels follow the scene every frame without React renders. */
function positionTags(O: OfficeApi, root: HTMLElement | null, data: OfficeData, live: { needs: Map<string, number> }) {
  if (!root) return;
  O.project((P, agents) => {
    for (const el of root.querySelectorAll<HTMLElement>('[data-zone]')) {
      const t = data.TEAMS.find(x => x.id === el.dataset.zone); if (!t) continue;
      const [x, y] = P(t.pod[0], 0, t.pod[1] + 5.3); el.style.transform = `translate(${x}px,${y}px) translate(-50%,-50%)`;
      const n = t.m.reduce((sum, r) => sum + (live.needs.get(r) ?? 0), 0); const s = el.querySelector('small')!;
      s.textContent = n ? `${n} need${n === 1 ? 's' : ''} you` : `${t.m.length} ${t.m.length === 1 ? 'teammate' : 'teammates'}`; s.dataset.need = n ? '1' : '';
    }
    for (const el of root.querySelectorAll<HTMLElement>('[data-agent]')) {
      const a = agents[el.dataset.agent!]; if (!a) continue; const o = a.ch.obj;
      const [x, y, front] = P(o.position.x, a.ch.seated() ? 1.85 : 2.35, o.position.z);
      el.style.transform = `translate(${x}px,${y}px) translate(-50%,-100%)`; el.style.visibility = front ? 'visible' : 'hidden';
      const need = (live.needs.get(el.dataset.agent!) ?? 0) > 0; el.dataset.need = need ? '1' : '';
      const act = a.mode === 'walk' ? 'walking' : a.at?.group ? ACTIVITY[a.at.group] ?? (String(a.at.group).startsWith('room') ? 'in a room' : '') : '';
      el.querySelector('em')!.textContent = need ? 'needs you' : act ? `· ${act}` : '';
    }
  });
}


export interface Office3DActions {
  openSpace: (space: TeamSpaceId) => void; openDesk: (role: string) => void; openCompany: (id: string, name: string) => void;
  meetAbout: (id: string, name: string) => void; startRoom: (topic: string) => void; openPeople: () => void; openNeeds: () => void;
}

/** The 3D office home: eight AI teammates in six team pods, the management suite, two meeting rooms, the commons. */
export default function Office3D({ actions, onUnavailable }: { actions: Office3DActions; onUnavailable: () => void }) {
  const auth = useOsAuth();
  const host = useRef<HTMLDivElement>(null), tags = useRef<HTMLDivElement>(null);
  const {roster,shared,offline,interact}=useStudio(auth.userId??'');
  const [poolOpen, setPoolOpen] = useState(false);
  const {mates,people,slots,canEdit}=roster??{};
  const [picking, setPicking] = useState(false), [editing, setEditing] = useState<{ id: string; who: string; look: Record<string, string | number> | null } | null>(null);
  const { companies } = useOsCompanies();
  const attention = usePersonalAttention();
  const activity = useActivity(0);
  const [meeting, setMeeting] = useState<{ x: number; y: number } | null>(null), [toast, setToast] = useState('');
  const engine = useRef<OfficeApi | null>(null), live = useRef({ needs: new Map<string, number>(), breaks: new Map<string, boolean>(), actions, editSelf: () => {} });
  const needs = useMemo(() => { const m = new Map<string, number>(); for (const i of attention) { const role = String(i.payload.role ?? ''); if (role) m.set(role, (m.get(role) ?? 0) + 1); } return m; }, [attention]);
  const working = useMemo(() => (activity?.items ?? []).filter(i => i.group === 'working' && i.teamRole).map(i => ({ role: String(i.teamRole), title: i.title })), [activity]);
  const data = useMemo(() => mates && people && companies ? buildOfficeData({ mates, people, you: auth.userId ?? '', companies, slots, working }) : null, [mates, people, companies, slots, auth.userId, working]);
  const ready = Boolean(data && mates?.length);
  const editSelf = () => { const id = `h:${auth.userId}`; setPicking(false); setEditing({ id, who: 'Your', look: data?.H[id]?.look ?? null }); };
  const saveLook = async (look: Record<string, string | number> | null) => {
    if (!editing) return;
    const mate = editing.id.startsWith('h:') ? null : editing.id;
    const r = await fetch(mate ? '/api/os/teammates' : '/api/os/office/look', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(mate ? { role: mate, look } : { look }) });
    const d = await r.json().catch(() => ({})); if (!r.ok) throw Error(d.error || 'Could not save.');
    window.dispatchEvent(new Event('nucleas:office-changed'));
    setToast('Saved. Everyone sees the new look in the office.');
  };
  useEffect(() => { live.current.editSelf = editSelf; });
  useEffect(() => { live.current.needs = needs; live.current.actions = actions; live.current.breaks = new Map((mates ?? []).map(m => [m.role, m.showBreaks])); }, [needs, actions, mates]);

  const layout = data && JSON.stringify([data.HUMAN_IDS,Object.keys(data.M),data.CO]);
  const latest = useRef(data);
  useEffect(()=>{
    latest.current=data;
    const O=engine.current;
    if (!O || !data) return;
    for (const [id,p] of Object.entries({...data.M,...data.H})) O.updateLook(id,p.look);
  },[data]);
  useEffect(() => {
    if (!ready || !host.current) return;

    let cancelled = false;
    (async () => {
      try { await script('/office/3d/three.min.js'); await script('/office/3d/rig.js'); await script('/office/3d/office.js?v=focus1', true); }
      catch { if (!cancelled) onUnavailable(); return; }
      const O = window.Office; if (cancelled || !O || !host.current || engine.current) return;
      const you = `h:${auth.userId}`;
      const ok = O.init(host.current, latest.current!, {
        shared: () => shared.current,
        you,
        // A teammate with a request for you raises a hand and stays at the desk.
        state: (id: string) => (live.current.needs.get(id) ?? 0) > 0 ? 'need' : 'work',
        breaks: (id: string) => live.current.breaks.get(id) !== false,
        click: (p: Pick) => {
          const a = live.current.actions;
          if (p.kind === 'mate' && p.id) { const role = p.id; O.flyToAgent(role, () => a.openDesk(role)); }
          if (p.kind === 'team' && p.id) { const t = latest.current!.TEAMS.find(x => x.id === p.id); if (t) O.flyToXZ(t.pod[0], t.pod[1], 26, () => a.openSpace(t.id as TeamSpaceId)); }
          if (p.kind === 'company' && p.id) { const b = O.brand[p.id]; const name = latest.current!.CO[p.id]?.name ?? ''; if (b) O.flyToXZ(b.x, b.z, 20, () => a.openCompany(p.id!, name)); else a.openCompany(p.id, name); }
          if (p.kind === 'management') a.openPeople();
          if (p.kind === 'coffee' || p.kind === 'water') { setOfficeLeisure(p.kind); O.focus(p.kind === 'coffee' ? 14.2 : 12.6, p.kind === 'coffee' ? 19.5 : 13.6, 16); }
          if (p.kind === 'pool') {
            setOfficeLeisure('pool');
            setMeeting(null);
            setPicking(false);
            setPoolOpen(true);
            O.focus(19.5, 9.6, 16);
            // The scene has one animation slot. Anyone can still join the shared game.
            if (!shared.current.pool || performance.now() + shared.current.offset - shared.current.pool.start >= 60000) {
              void interact('pool').catch(e=>setToast(e.message));
            }
          }
          if (p.kind === 'tv') {
            // Your character sits on the sofa. The TV comes on for them; a second click while seated turns it off.
            const seated = (() => { let at = false; O.project((_P, agents) => { at = agents[you]?.at?.group === 'couch'; }); return at; })();
            setOfficeLeisure('couch');
            if (!shared.current.tv || seated) void interact('tv').catch(e=>setToast(e.message));
            O.focus(29, 16, 16);
          }
          if (p.kind === 'meeting') { const r = host.current!.getBoundingClientRect(); setMeeting({ x: r.width / 2, y: r.height / 2 }); }
          if (p.kind === 'townhall') a.startRoom('Town hall');
          if (p.kind === 'human' && p.id === you) live.current.editSelf();
        },
        frame: () => positionTags(O, tags.current, latest.current!, live.current),
      });
      if (!ok) { onUnavailable(); return; }
      engine.current = O; O.reset(); O.active(true);
    })();
    return () => { cancelled = true; engine.current?.dispose(); engine.current=null; };
  }, [ready, layout, auth.userId, onUnavailable, shared, interact]);
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(''), 4000); return () => clearTimeout(t); }, [toast]);

  if (!ready) return <div className={styles.loading} role="status">{offline ? 'Reconnecting to the shared office…' : mates && !mates.length ? 'The office could not load your teammates.' : 'Opening the office…'}</div>;
  return <div className={styles.office}>
    <div ref={host} className={styles.scene} />
    <div ref={tags} className={styles.tags}>
      {data!.TEAMS.map(t => <button key={t.id} type="button" data-zone={t.id} className={styles.zone} onClick={() => actions.openSpace(t.id as TeamSpaceId)}><span style={{ background: t.c }} />{t.name}<small /></button>)}
      {Object.entries(data!.M).map(([id, m]) => <button key={id} type="button" data-agent={id} className={styles.tag} onClick={() => actions.openDesk(id)} title={`${m.name} · ${m.role} · ${m.task}`}><b>{m.name.split(' ')[0]}</b><em /></button>)}
      {Object.entries(data!.H).map(([id, h]) => <span key={id} data-agent={id} className={`${styles.tag} ${styles.human}`}><b>{h.you ? 'You' : h.name}</b><em /></span>)}
    </div>
    <div className={styles.toolbar}>
      <button type="button" className="ui-button min-h-11" onClick={() => window.Office?.reset()}>Reset view</button>
      <button type="button" className="ui-button min-h-11" aria-expanded={picking} onClick={() => canEdit ? setPicking(v => !v) : editSelf()}>Customize</button>
      {attention.length > 0 && <button type="button" className="ui-button-primary min-h-11" onClick={actions.openNeeds}>{attention.length} {attention.length === 1 ? 'request needs' : 'requests need'} you</button>}
    </div>
    {meeting && <div className={styles.pop} role="dialog" aria-label="Start a meeting">
      <strong>Start a live room</strong>
      <p>Meet with colleagues and one AI teammate, by typing or voice. Ending it saves what was decided.</p>
      <button type="button" className="ui-button-primary min-h-11" onClick={() => { setMeeting(null); actions.startRoom(''); }}>Start a live room</button>
      <strong>Or plan with the team</strong>
      <p>Pick a company. Your teammates draft a plan with you.</p>
      <div className={styles.popList}>{(companies ?? []).map(c => <button key={c.id} type="button" className="ui-button min-h-11" onClick={() => { setMeeting(null); actions.meetAbout(c.id, c.name); }}>{c.name}</button>)}</div>
      <button type="button" className="ui-button min-h-11" onClick={() => setMeeting(null)}>Cancel</button>
    </div>}
    {picking && <div className={styles.picker} role="menu" aria-label="Whose look">
      <button type="button" role="menuitem" onClick={editSelf}>Your look</button>
      {Object.entries(data!.M).map(([id, m]) => <button key={id} type="button" role="menuitem" onClick={() => { setPicking(false); setEditing({ id, who: m.name, look: m.look }); }}>{m.name} <small className="text-text-secondary">· {m.role}</small></button>)}
    </div>}
    {editing && <Customizer key={editing.id} who={editing.who} start={editing.look} save={saveLook} onClose={() => setEditing(null)} />}
    {(toast||offline) && <p className={styles.toast} role="status">{toast||'Reconnecting to the shared office…'}</p>}
    {poolOpen && <PoolPanel onClose={() => setPoolOpen(false)} />}
  </div>;
}
