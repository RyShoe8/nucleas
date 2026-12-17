'use client';
import { useEffect, useRef, useState } from 'react';
import ErrorMessage from '@/components/os/errors/ErrorMessage';
import { visibleInterval } from '@/lib/os/visibleInterval';
import type { TeamRole } from '@/lib/companies/teamRoles';
import { post } from '../comms/TeamChat';
import { Avatar } from './TeamParts';
import { firstName } from './useTeamWork';
import styles from './Teams.module.css';

interface Line { id: string; authorName: string; text: string; at: string; mine: boolean; teammateRole?: string }

/** The piece of work a conversation is about, so the teammate answers with that problem in front of it. */
export type ChatFocus = { jobId: string; runId?: string; opportunityId?: string; deliveryId?: string; error?: string };

/**
 * This person's own conversation with one teammate. On the desk it is the whole conversation; on a piece of work
 * it opens with that work's problem in focus, so the person can work it out with the teammate right there.
 * Every message gets an answer; nothing here starts work by itself.
 */
export default function DeskChat({ role, name: given, focus, opener, suggestions, extra, compact = false }: {
  role?: TeamRole; name?: string; focus?: ChatFocus; opener?: string; suggestions?: string[]; extra?: React.ReactNode; compact?: boolean;
}) {
  const [room, setRoom] = useState(''), [name, setName] = useState(given ?? ''), [lines, setLines] = useState<Line[] | null>(null), [text, setText] = useState('');
  const [busy, setBusy] = useState(false), [thinking, setThinking] = useState(false), [error, setError] = useState('');
  const end = useRef<HTMLDivElement>(null), opened = useRef(false);
  const first = firstName(name || 'your teammate');
  const jobId = focus?.jobId;
  useEffect(() => {
    let live = true;
    void (post('/api/os/teammates/desk', role ? { role } : { jobId }) as Promise<{ id: string; name?: string }>).then(d => { if (live) { setRoom(d.id); if (d.name) setName(d.name); } })
      .catch(e => { if (live) setError(e instanceof Error ? e.message : 'Could not open the conversation.'); });
    return () => { live = false; };
  }, [role, jobId]);
  const load = async (id = room) => {
    if (!id) return;
    const r = await fetch(`/api/os/comms/team/${id}`, { cache: 'no-store' }); const d = await r.json().catch(() => ({}));
    if (r.ok) setLines(d.messages);
  };
  useEffect(() => {
    if (!room) return;
    let live = true;
    const tick = () => { if (live) void load(room).catch(() => undefined); };
    queueMicrotask(tick); const stop = visibleInterval(tick, 10_000);
    return () => { live = false; stop(); };
  }, [room]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { const box = end.current; if (box) box.scrollTop = box.scrollHeight; }, [lines?.length, thinking]);
  const send = async (body: string) => {
    body = body.trim(); if (!body || !room) return;
    setBusy(true); setError('');
    try {
      await post(`/api/os/comms/team/${room}`, { text: body }); setText(''); await load();
      setThinking(true);
      await post(`/api/os/comms/team/${room}/room`, { action: 'ask', ...(focus ? { focus } : {}) }); await load();
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not send.'); }
    finally { setBusy(false); setThinking(false); }
  };
  // Opened from a problem: ask the first question for the person, so the answer is the first thing they see.
  useEffect(() => {
    if (!room || !opener || opened.current) return;
    opened.current = true;
    void send(opener);
  }, [room, opener]); // eslint-disable-line react-hooks/exhaustive-deps
  // On a piece of work, show only this conversation's recent lines; the full history stays on the desk.
  const shown = compact && lines ? lines.slice(-6) : lines;
  return <div className={`flex min-h-0 flex-1 flex-col ${compact ? 'rounded-lg border border-border' : ''}`}>
    <div ref={end} className={`${styles.msgs} flex-1`} style={compact ? { maxHeight: 340 } : undefined} aria-live="polite">
      {lines === null && !error && <p role="status" className="text-sm text-text-secondary">Opening the conversation…</p>}
      {lines?.length === 0 && !thinking && <p className="text-sm text-text-secondary">Ask {first} anything about their work: what they are doing, what is left, or what they need from you.</p>}
      {shown?.map(m => <div key={m.id} className={styles.msg}><Avatar name={m.teammateRole ? name : m.authorName} role={m.teammateRole ?? undefined} />
        <div className="min-w-0"><div className={styles.who}>{m.teammateRole ? name : m.mine ? 'You' : m.authorName}<small>{new Date(m.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</small></div><p>{m.text}</p></div></div>)}
      {thinking && <p role="status" className="text-sm text-text-secondary">{first} is typing…</p>}
    </div>
    <div className={styles.compose}>
      {error && <ErrorMessage>{error}</ErrorMessage>}
      <div className={styles.sugs}>
        {(suggestions ?? ['What are you working on?', 'What is left?', 'What do you need from me?']).map(s => <button key={s} type="button" className={styles.chip} disabled={busy || !room} onClick={() => void send(s)}>{s}</button>)}
        {extra}
      </div>
      <form className={styles.composer} onSubmit={e => { e.preventDefault(); void send(text); }}>
        <textarea rows={1} value={text} maxLength={4000} placeholder={`Talk to ${first} about this work`} aria-label={`Message ${first}`} disabled={busy || !room}
          onChange={e => setText(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void send(text); } }} />
        <button type="submit" className={`${styles.btn} ${styles.pri}`} disabled={busy || !room || !text.trim()}>Send</button>
      </form>
    </div>
  </div>;
}
