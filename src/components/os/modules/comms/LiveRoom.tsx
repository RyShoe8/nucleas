'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import ErrorMessage from '@/components/os/errors/ErrorMessage';
import type { TeamChannelView, TeamRoomView } from './TeamChat';
import type { useRoomVoice } from './useRoomVoice';

interface Mate { role: string; name: string }

const send = async (url: string, body: object) => {
  const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw Error(data.error || 'Something went wrong. Try again.');
  window.dispatchEvent(new Event('nucleas:team-chat'));
  return data;
};

/** Saying the teammate's first name (or full name) in the room brings them in. */
export function mentions(text: string, name: string): boolean {
  const first = name.trim().split(/\s+/)[0];
  if (!first) return false;
  const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|[^\\p{L}])@?${escape(first)}([^\\p{L}]|$)`, 'iu').test(text);
}

/** The teammates named in a line of the room, in the room's order. */
export const mentioned = (text: string, mates: Mate[]) => mates.filter(m => mentions(text, m.name)).map(m => m.role);

/** Asks the room's teammates to reply, one after another; each reply lands as a room message. */
export function useRoomTeammate(roomId: string, onReply: () => void) {
  const [thinking, setThinking] = useState<string | null>(null), [error, setError] = useState('');
  const queue = useRef<string[]>([]), running = useRef(false), done = useRef(onReply);
  useEffect(() => { done.current = onReply; }, [onReply]);
  /** `roles` empty asks the room's first teammate. */
  const ask = useCallback(async (roles: string[] = [''], focus?: object) => {
    for (const r of roles) if (!queue.current.includes(r)) queue.current.push(r);
    if (running.current) return;
    running.current = true; setError('');
    try {
      while (queue.current.length) {
        const role = queue.current[0];
        setThinking(role);
        try { await send(`/api/os/comms/team/${roomId}/room`, { action: 'ask', ...(role ? { role } : {}), ...(focus ? { focus } : {}) }); done.current(); }
        catch (e) { setError(e instanceof Error ? e.message : 'Try again.'); }
        queue.current.shift();
      }
    } finally { running.current = false; setThinking(null); }
  }, [roomId]);
  return { busy: thinking !== null, thinking, error, ask };
}

/** Live rooms on the team chat start page: open rooms to join, and a short form to start one. */
export function RoomStart({ rooms, onOpen, initial }: { rooms: TeamChannelView[]; onOpen: (id: string) => void; initial?: { topic?: string; teammateRoles?: string[]; companyId?: string } }) {
  const [mates, setMates] = useState<Mate[]>([]);
  const [topic, setTopic] = useState(initial?.topic ?? ''), [picked, setPicked] = useState<string[]>(initial?.teammateRoles ?? []);
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  useEffect(() => {
    let live = true;
    const load = async () => {
      try { const r = await fetch('/api/os/teammates', { cache: 'no-store' }); const d = await r.json(); if (r.ok && live) setMates(d.teammates ?? []); } catch { /* the form still works without a teammate */ }
    };
    queueMicrotask(() => void load());
    return () => { live = false; };
  }, []);
  const roles = mates.filter(m => picked.includes(m.role)).map(m => m.role);
  const toggle = (role: string) => setPicked(p => p.includes(role) ? p.filter(r => r !== role) : [...p, role]);
  const start = async () => {
    setBusy(true); setError('');
    try { const d = await send('/api/os/comms/team', { room: { topic, teammateRoles: roles, companyId: initial?.companyId } }); setTopic(''); onOpen(d.id); }
    catch (e) { setError(e instanceof Error ? e.message : 'Try again.'); } finally { setBusy(false); }
  };
  const open = rooms.filter(r => !r.room?.endedAt), ended = rooms.filter(r => r.room?.endedAt);
  const withNames = (r: TeamChannelView) => (r.room?.teammates ?? []).map(m => m.name).join(', ');
  return <section className="space-y-2" aria-label="Live rooms">
    <h3 className="text-sm font-medium">Live rooms</h3>
    {open.length > 0 && <div className="grid gap-2">{open.map(r => <button key={r.id} type="button" className="ui-card-interactive min-h-11 px-4 py-2 text-left" onClick={() => onOpen(r.id)}>
      <strong className="flex items-center gap-2"><span className="h-2 w-2 rounded-full bg-emerald-400" aria-hidden />{r.name}</strong>
      <span className="block text-xs text-text-secondary">{withNames(r) ? `With ${withNames(r)} · ` : ''}Join</span>
    </button>)}</div>}
    <form className="ui-card p-3 space-y-2" onSubmit={e => { e.preventDefault(); void start(); }}>
      <input className="ui-control w-full min-h-11" placeholder="What is the room about? Like launch week" aria-label="Room topic" value={topic} maxLength={60} onChange={e => setTopic(e.target.value)} disabled={busy} />
      {mates.length > 0 && <fieldset className="space-y-1" disabled={busy}>
        <legend className="text-xs text-text-secondary">AI teammates in the room{roles.length ? ` · ${roles.length}` : ' · none'}</legend>
        <div className="flex flex-wrap gap-2">{mates.map(m => <button key={m.role} type="button" aria-pressed={picked.includes(m.role)} className={`${picked.includes(m.role) ? 'ui-button-primary' : 'ui-button'} min-h-11`} onClick={() => toggle(m.role)}>{picked.includes(m.role) ? '✓ ' : '+ '}{m.name}</button>)}</div>
      </fieldset>}
      <div className="flex justify-end">
        <button type="submit" className="ui-button-primary min-h-11" disabled={busy || topic.trim().length < 2}>{busy ? 'Starting…' : 'Start room'}</button>
      </div>
      <p className="text-[11px] text-text-secondary">Everyone in your organization can join. Say a teammate&apos;s name to bring them in. When you end the room, {roles.length > 1 ? 'the first teammate' : 'the teammate'} writes down what was decided and who does what next.</p>
    </form>
    {error && <ErrorMessage>{error}</ErrorMessage>}
    {ended.length > 0 && <details className="text-sm"><summary className="cursor-pointer text-text-secondary min-h-11 flex items-center">Ended this week ({ended.length})</summary>
      <div className="grid gap-2 mt-1">{ended.map(r => <button key={r.id} type="button" className="ui-card-interactive min-h-11 px-4 py-2 text-left" onClick={() => onOpen(r.id)}><strong>{r.name}</strong><span className="block text-xs text-text-secondary">See the outcome</span></button>)}</div>
    </details>}
  </section>;
}

/** The controls along the top of a live room: voice, ask the teammate, end with an outcome. One primary action at a time. */
export function RoomBar({ roomId, room, voice, mate, onEnded }: { roomId: string; room: TeamRoomView; voice: ReturnType<typeof useRoomVoice>; mate: ReturnType<typeof useRoomTeammate>; onEnded: () => void }) {
  const [confirm, setConfirm] = useState(false), [ending, setEnding] = useState(false), [error, setError] = useState('');
  if (room.endedAt) return null;
  const end = async () => {
    setEnding(true); setError('');
    try { await send(`/api/os/comms/team/${roomId}/room`, { action: 'end' }); setConfirm(false); onEnded(); }
    catch (e) { setError(e instanceof Error ? e.message : 'Try again.'); } finally { setEnding(false); }
  };
  const others = voice.people.length;
  return <div className="border-b border-border px-3 sm:px-4 py-2 space-y-2">
    <div className="flex flex-wrap items-center gap-2">
      {voice.state === 'on'
        ? <>
          <button type="button" className="ui-button min-h-11" aria-pressed={voice.muted} onClick={voice.toggleMute}>{voice.muted ? 'Unmute' : 'Mute'}</button>
          <button type="button" className="ui-button min-h-11" onClick={voice.leave}>Stop talking</button>
          <span className="text-xs text-text-secondary" aria-live="polite">{voice.speaking.length ? `${voice.speaking.join(', ')} speaking` : others ? `On a call with ${voice.people.join(', ')}` : voice.muted ? 'Muted' : 'Listening. What you say is written into the room.'}</span>
        </>
        : <button type="button" className="ui-button-primary min-h-11" disabled={voice.state === 'joining'} onClick={() => void voice.join()}>{voice.state === 'joining' ? 'Starting…' : 'Talk'}</button>}
      {room.teammates.map(m => <button key={m.role} type="button" className="ui-button min-h-11" disabled={mate.busy} onClick={() => void mate.ask([m.role])}>{mate.thinking === m.role ? `${m.name} is thinking…` : `Ask ${m.name}`}</button>)}
      {room.teammates.length > 1 && <button type="button" className="ui-button min-h-11" disabled={mate.busy} onClick={() => void mate.ask(room.teammates.map(m => m.role))}>Ask everyone</button>}
      <span className="flex-1" />
      {confirm
        ? <><span className="text-xs text-text-secondary">{room.teammateName ? `End the room? ${room.teammateName} writes the outcome.` : 'End the room for everyone?'}</span>
          <button type="button" className="ui-button min-h-11" disabled={ending} onClick={() => void end()}>{ending ? 'Ending…' : 'Yes, end it'}</button>
          <button type="button" className="ui-button min-h-11" disabled={ending} onClick={() => setConfirm(false)}>Keep going</button></>
        : <button type="button" className="ui-button min-h-11" onClick={() => setConfirm(true)}>End room</button>}
    </div>
    {voice.notice && <p className="text-xs text-amber-300">{voice.notice}</p>}
    {(mate.error || error) && <ErrorMessage className="text-xs">{mate.error || error}</ErrorMessage>}
  </div>;
}
