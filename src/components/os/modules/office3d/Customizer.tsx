'use client';
import { useEffect, useRef, useState } from 'react';
import ErrorMessage from '@/components/os/errors/ErrorMessage';
import styles from './Office3D.module.css';

type Look = Record<string, string | number>;
interface RigLists { LOOK_DEFAULT: Look; BODIES: string[]; SKINS: string[]; EYES: string[]; HAIRS: string[]; FACIALS: string[]; GLASSES: string[]; TOPS: string[]; BOTTOMS: string[]; EXTRAS: string[] }
type Preview = { set: (look: Look, state?: string) => void; play: (state: string) => void; dispose: () => void };

const COLOURS = ['#e2603e', '#3d7fe0', '#c0569e', '#169c9c', '#d39a1f', '#6f8091', '#2c6b4b', '#8e3f73', '#f4f1ea', '#2b2f3a', '#b86e2a', '#5a5fd6'];
const HAIR = ['#14100e', '#2d1f17', '#4a3426', '#8a4b26', '#c5ad74', '#e1c27a', '#8a8a8a', '#d9d4cc', '#b4563a'];
const PANTS = ['#2b2f3a', '#33302c', '#3a3326', '#25282d', '#3c5a80', '#4a5a6e', '#7a6a58', '#b4563a'];
const label = (s: string) => s === 'none' ? 'None' : s === 'sidepart' ? 'Side part' : s === 'topknot' ? 'Top knot' : s[0].toUpperCase() + s.slice(1);

/** Side drawer with a live, waving 3D preview. Saving updates the character in the office without a reload. */
export default function Customizer({ who, start, save, onClose }: { who: string; start: Look | null; save: (look: Look | null) => Promise<void>; onClose: () => void }) {
  const rig = (window as unknown as { Rig?: RigLists }).Rig;
  const [look, setLook] = useState<Look>(() => ({ ...(rig?.LOOK_DEFAULT ?? {}), ...(start ?? {}) }));
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const box = useRef<HTMLDivElement>(null), preview = useRef<Preview | null>(null);
  useEffect(() => {
    const O = (window as unknown as { Office?: { preview?: (el: HTMLElement, look: Look) => Preview } }).Office;
    if (box.current && O?.preview) preview.current = O.preview(box.current, look);
    return () => { preview.current?.dispose(); preview.current = null; };
    // The preview is created once; later changes go through set().
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => { const close = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); }; window.addEventListener('keydown', close); return () => window.removeEventListener('keydown', close); }, [onClose]);
  if (!rig) return null;
  const change = (key: string, value: string | number) => { const next = { ...look, [key]: value }; setLook(next); preview.current?.set(next); };
  const seg = (key: string, options: string[]) => <div className={styles.seg} role="radiogroup" aria-label={key}>{options.map(o => <button key={o} type="button" role="radio" aria-checked={look[key] === o} onClick={() => change(key, o)}>{label(o)}</button>)}</div>;
  const swatches = (key: string, list: string[]) => <div className={styles.swatches}>{list.map(c => <button key={c} type="button" aria-label={c} aria-pressed={look[key] === c} style={{ background: c }} onClick={() => change(key, c)} />)}</div>;
  const rows: [string, React.ReactNode][] = [
    ['Body', seg('body', rig.BODIES)], ['Skin', swatches('skin', rig.SKINS)], ['Eyes', swatches('eyes', rig.EYES)], ['Hair', seg('hair', rig.HAIRS)],
    ['Hair colour', swatches('hairColor', HAIR)], ['Facial hair', seg('facial', rig.FACIALS)], ['Glasses', seg('glasses', rig.GLASSES)], ['Top', seg('top', rig.TOPS)],
    ['Top colour', swatches('topColor', COLOURS)], ['Bottoms', seg('bottom', rig.BOTTOMS)], ['Bottoms colour', swatches('pants', PANTS)], ['Extras', seg('extra', rig.EXTRAS)],
    ['Extras colour', swatches('accColor', ['#222222', ...COLOURS.slice(0, 8)])],
    ['Height', <input key="h" type="range" min={0.9} max={1.1} step={0.01} value={Number(look.height ?? 1)} aria-label="Height" className="w-full" onChange={e => change('height', Number(e.target.value))} />],
    ['Preview a move', <div key="m" className={styles.seg}>{['wave', 'walk', 'type', 'talk', 'cheer', 'pool', 'drink', 'raise'].map(s => <button key={s} type="button" onClick={() => preview.current?.play(s)}>{label(s)}</button>)}</div>],
  ];
  const run = async (value: Look | null) => { setBusy(true); setError(''); try { await save(value); onClose(); } catch (e) { setError(e instanceof Error ? e.message : 'Could not save.'); } finally { setBusy(false); } };
  return <aside className={styles.drawer} aria-label={`Customize ${who}`}>
    <header><h2>{who}&apos;s look</h2><button type="button" className="ui-button min-h-11" onClick={onClose} aria-label="Close">×</button></header>
    <div ref={box} className={styles.preview} />
    <div className={styles.controls}>{rows.map(([t, c]) => <div key={t}><h4>{t}</h4>{c}</div>)}</div>
    {error && <ErrorMessage>{error}</ErrorMessage>}
    <footer><button type="button" className="ui-button min-h-11" disabled={busy} onClick={() => void run(null)}>Reset to default</button><button type="button" className="ui-button-primary min-h-11" disabled={busy} onClick={() => void run(look)}>{busy ? 'Saving…' : 'Save look'}</button></footer>
  </aside>;
}
