'use client';
import {actionReceipt} from '@/lib/voice/actionReceipt';
import { useEffect, useRef, useState } from 'react';
import ErrorMessage from '@/components/os/errors/ErrorMessage';
import { visibleInterval } from '@/lib/os/visibleInterval';

import {useWindowManager} from '@/hooks/os/useWindowManager';
function MeetingLink({id}:{id?:string}){const wm=useWindowManager();return <div className="p-3"><button className="ui-button-primary" onClick={()=>wm.open('comms',{payload:{view:'meetings',...(id?{channelId:id}:{})}})}>Open meetings</button></div>}
export interface TeamRoomView { teammateRole: string | null; teammateName: string | null; teammates: { role: string; name: string }[]; companyId: string | null; endedAt: string | null; outcome: string | null; canDelete: boolean }
export interface TeamChannelView { id: string; kind: 'channel' | 'dm' | 'room'; name: string; topic: string; unread: boolean; lastMessageAt: string | null; withUserId?: string; room?: TeamRoomView }
export interface TeamChatData { channels: TeamChannelView[]; people: { id: string; name: string }[]; me: string }
export interface Message { id: string; authorUserId: string; authorName: string; text: string; at: string; mine: boolean; teammateRole?: string; voice?: boolean; responseState?:string }

/** Channels, direct messages and people, refreshed when anything changes in the organization. */
export function useTeamChat() {
  const [data, setData] = useState<TeamChatData | null>(null);
  useEffect(() => {
    let live = true;
    const load = async () => {
      try { const r = await fetch('/api/os/comms/team', { cache: 'no-store' }); if (r.ok && live) setData(await r.json()); } catch { /* keep the last list */ }
    };
    const stop = visibleInterval(() => void load(), 30_000); queueMicrotask(() => void load());
    window.addEventListener('nucleas:jobs-changed', load); window.addEventListener('nucleas:team-chat', load);
    return () => { live = false; stop(); window.removeEventListener('nucleas:jobs-changed', load); window.removeEventListener('nucleas:team-chat', load); };
  }, []);
  return data;
}

export const teamLabel = (c: TeamChannelView, data: TeamChatData) => c.kind === 'channel' ? `# ${c.name}` : c.kind === 'room' ? c.name : data.people.find(p => p.id === c.withUserId)?.name ?? 'Direct message';

export const post = async (url: string, body: object) => {
  const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw Error(data.error || 'Something went wrong. Try again.');
  window.dispatchEvent(new Event('nucleas:team-chat'));
  return data as { id: string };
};

/** Start page: open channels, people to message and a new channel form. Good on a phone: one column, big targets. */
function TeamStart({ data, onOpen }: { data: TeamChatData; onOpen: (id: string) => void }) {
  const [name, setName] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const run = async (fn: () => Promise<{ id: string }>) => { setBusy(true); setError(''); try { onOpen((await fn()).id); } catch (e) { setError(e instanceof Error ? e.message : 'Try again.'); } finally { setBusy(false); } };
  const channels = data.channels.filter(c => c.kind === 'channel');
  return <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-6 max-w-2xl">
    <div><h2 className="text-base font-semibold">Team chat</h2><p className="text-sm text-text-secondary mt-1">Use channels for updates or open Meetings to plan together.</p></div>
    {error && <ErrorMessage>{error}</ErrorMessage>}
    <MeetingLink />
    <section className="space-y-2"><h3 className="text-sm font-medium">Channels</h3>
      <div className="grid gap-2">{channels.map(c => <button key={c.id} type="button" className="ui-card-interactive min-h-11 px-4 py-2 text-left" onClick={() => onOpen(c.id)}><strong># {c.name}</strong>{c.topic && <span className="block text-xs text-text-secondary">{c.topic}</span>}</button>)}</div>
      <form className="flex gap-2" onSubmit={e => { e.preventDefault(); void run(() => post('/api/os/comms/team', { name })).then(() => setName('')); }}>
        <input className="ui-control flex-1 min-h-11" placeholder="New channel name, like launch-plan" aria-label="New channel name" value={name} maxLength={40} onChange={e => setName(e.target.value)} disabled={busy} />
        <button type="submit" className="ui-button min-h-11" disabled={busy || name.trim().length < 2}>Create</button>
      </form>
    </section>
    <section className="space-y-2"><h3 className="text-sm font-medium">Message someone</h3>
      <div className="flex flex-wrap gap-2">{data.people.filter(p => p.id !== data.me).map(p => <button key={p.id} type="button" className="ui-button min-h-11" disabled={busy} onClick={() => void run(() => post('/api/os/comms/team', { userId: p.id }))}>{p.name}</button>)}</div>
      {data.people.length < 2 && <p className="text-sm text-text-secondary">Invite people to your organization to message them here.</p>}
    </section>
  </div>;
}

function Conversation({ channel, data, onBack }: { channel: TeamChannelView; data: TeamChatData; onBack: () => void }) {
  const [messages, setMessages] = useState<Message[] | null>(null), [more, setMore] = useState(false), [error, setError] = useState('');
  const [text, setText] = useState(''), [sending, setSending] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let live = true;
    const load = async () => {
      try { const r = await fetch(`/api/os/comms/team/${channel.id}`, { cache: 'no-store' }); const d = await r.json(); if (!r.ok) throw Error(d.error); if (live) { setMessages(d.messages); setMore(d.more); setError(''); } }
      catch (e) { if (live) setError(e instanceof Error && e.message ? e.message : 'Could not load messages.'); }
    };
    const stop = visibleInterval(() => void load(), 10_000); queueMicrotask(() => void load());
    window.addEventListener('nucleas:jobs-changed', load);
    return () => { live = false; stop(); window.removeEventListener('nucleas:jobs-changed', load); };
  }, [channel.id, tick]);
  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }); }, [messages?.length]);
  const older = async () => {
    if (!messages?.length) return;
    const r = await fetch(`/api/os/comms/team/${channel.id}?before=${encodeURIComponent(messages[0].at)}`, { cache: 'no-store' }); const d = await r.json();
    if (r.ok) { setMessages([...d.messages, ...messages]); setMore(d.more); }
  };
  const send = async () => {
    const body = text.trim(); if (!body) return;
    const report=actionReceipt();
    setSending(true); setError('');
    try {
      await post(`/api/os/comms/team/${channel.id}`, { text: body }); report({success:true,message:'Team message saved.'}); setText(''); setTick(n => n + 1);

    }
    catch (e) { report({success:false,message:'Check the conversation before trying again.'});setError(e instanceof Error ? e.message : 'Could not send.'); } finally { setSending(false); }
  };
  const title = teamLabel(channel, data);
  return <div className="flex-1 min-w-0 flex flex-col min-h-0">
    <header className="flex items-center gap-2 px-3 sm:px-4 py-2 border-b border-border">
      <button type="button" className="ui-button min-h-11 sm:hidden" onClick={onBack} aria-label="Back to team chat">‹</button>
      <div className="min-w-0"><h2 className="text-base font-semibold truncate">{title}</h2>{channel.topic && <p className="text-xs text-text-secondary truncate">{channel.topic}</p>}</div>
    </header>
    <div className="flex-1 overflow-y-auto px-3 sm:px-4 py-3 space-y-3" aria-live="polite">
      {more && <button type="button" className="ui-button min-h-11" onClick={() => void older()}>Show earlier messages</button>}
      {messages === null && !error && <p role="status" className="text-sm text-text-secondary">Loading…</p>}
      {messages?.length === 0 && <p className="text-sm text-text-secondary">No messages yet. Say hello.</p>}
      {messages?.map(m => <div key={m.id} className={`max-w-[85%] w-fit rounded-2xl px-3 py-2 ${m.mine ? 'ml-auto' : 'bg-background-card'}`} style={m.mine ? { background: 'color-mix(in srgb, var(--primary) 18%, transparent)' } : m.teammateRole ? { borderLeft: '3px solid var(--primary)' } : undefined}>
        <p className="text-xs text-text-secondary">{m.mine ? 'You' : m.authorName}{m.teammateRole ? ' · AI teammate' : ''}{m.voice ? ' · spoken' : ''} · {new Date(m.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</p>
        <p className="text-sm whitespace-pre-wrap break-words">{m.text}</p>
      </div>)}
      <div ref={end} />
    </div>
    {error && <ErrorMessage className="px-4">{error}</ErrorMessage>}
    <form className="flex gap-2 p-2 sm:p-3 border-t border-border" style={{ paddingBottom: 'max(8px, env(safe-area-inset-bottom))' }} onSubmit={e => { e.preventDefault(); void send(); }}>
      <textarea data-voice-draft={channel.id} className="ui-control flex-1 min-h-11 max-h-40 resize-none" rows={1} placeholder={`Message ${title}`} aria-label={`Message ${title}`} maxLength={4000} value={text} disabled={sending}
        onChange={e => setText(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void send(); } }} />
      <button type="submit" className="ui-button-primary min-h-11" disabled={sending || !text.trim()}>{sending ? 'Sending…' : 'Send'}</button>
    </form>
  </div>;
}

export default function TeamChatView({ data, channelId, onOpen }: { data: TeamChatData | null; channelId?: string; onOpen: (id?: string) => void }) {
  if (!data) return <p role="status" className="p-6 text-sm text-text-secondary">Loading team chat…</p>;
  const channel = channelId ? data.channels.find(c => c.id === channelId) : undefined;
  if(channel?.kind==="room")return <MeetingLink id={channel.id}/>;
  return channel ? <Conversation key={channel.id} channel={channel} data={data} onBack={() => onOpen()} /> : <TeamStart data={data} onOpen={id => onOpen(id)} />;
}
