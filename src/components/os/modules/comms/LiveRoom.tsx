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

/** Asks the room's teammate to reply. One request at a time; the reply lands as a room message. */
export function useRoomTeammate(roomId: string, onReply: () => void) {
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const pending = useRef(false), done = useRef(onReply);
  useEffect(() => { done.current = onReply; }, [onReply]);
  const ask = useCallback(async () => {
    if (pending.current) return;
    pending.current = true; setBusy(true); setError('');
    try { await send(`/api/os/comms/team/${roomId}/room`, { action: 'ask' }); done.current(); }
    catch (e) { setError(e instanceof Error ? e.message : 'Try again.'); }
    finally { pending.current = false; setBusy(false); }
  }, [roomId]);
  return { busy, error, ask };
}

/** Live rooms on the team chat start page: open rooms to join, and a short form to start one. */
export function RoomStart({ rooms, onOpen, initial }: { rooms: TeamChannelView[]; onOpen: (id: string) => void; initial?: { topic?: string; teammateRole?: string; companyId?: string } }) {
  const [mates, setMates] = useState<Mate[]>([]);
  const [topic, setTopic] = useState(initial?.topic ?? ''), [role, setRole] = useState(initial?.teammateRole ?? '');
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  useEffect(() => {
    let live = true;
    const load = async () => {
      try { const r = await fetch('/api/os/teammates', { cache: 'no-store' }); const d = await r.json(); if (r.ok && live) setMates(d.teammates ?? []); } catch { /* the form still works without a teammate */ }
    };
    queueMicrotask(() => void load());
    return () => { live = false; };
  }, []);
  const start = async () => {
    setBusy(true); setError('');
    try { const d = await send('/api/os/comms/team', { room: { topic, teammateRole: role || undefined, companyId: initial?.companyId } }); setTopic(''); onOpen(d.id); }
    catch (e) { setError(e instanceof Error ? e.message : 'Try again.'); } finally { setBusy(false); }
  };
  const open = rooms.filter(r => !r.room?.endedAt), ended = rooms.filter(r => r.room?.endedAt);
  return <section className="space-y-2" aria-label="Live rooms">
    <h3 className="text-sm font-medium">Live rooms</h3>
    {open.length > 0 && <div className="grid gap-2">{open.map(r => <button key={r.id} type="button" className="ui-card-interactive min-h-11 px-4 py-2 text-left" onClick={() => onOpen(r.id)}>
      <strong className="flex items-center gap-2"><span className="h-2 w-2 rounded-full bg-emerald-400" aria-hidden />{r.name}</strong>
      <span className="block text-xs text-text-secondary">{r.room?.teammateName ? `With ${r.room.teammateName} · ` : ''}Join</span>
    </button>)}</div>}
    <form className="ui-card p-3 space-y-2" onSubmit={e => { e.preventDefault(); void start(); }}>
      <input className="ui-control w-full min-h-11" placeholder="What is the room about? Like launch week" aria-label="Room topic" value={topic} maxLength={60} onChange={e => setTopic(e.target.value)} disabled={busy} />
      <div className="flex flex-wrap gap-2">
        <select className="ui-control flex-1 min-w-40 min-h-11" aria-label="AI teammate in the room" value={role} onChange={e => setRole(e.target.value)} disabled={busy}>
          <option value="">No AI teammate</option>
          {mates.map(m => <option key={m.role} value={m.role}>{m.name}</option>)}
        </select>
        <button type="submit" className="ui-button-primary min-h-11" disabled={busy || topic.trim().length < 2}>{busy ? 'Starting…' : 'Start room'}</button>
      </div>
      <p className="text-[11px] text-text-secondary">Everyone in your organization can join. When you end the room, the teammate writes down what was decided and who does what next.</p>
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
      {room.teammateName && <button type="button" className="ui-button min-h-11" disabled={mate.busy} onClick={() => void mate.ask()}>{mate.busy ? `${room.teammateName} is thinking…` : `Ask ${room.teammateName}`}</button>}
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
