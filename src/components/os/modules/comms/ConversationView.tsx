'use client';
import {actionReceipt} from '@/lib/voice/actionReceipt';
import ErrorMessage from '@/components/os/errors/ErrorMessage';

import styles from './Comms.module.css';

import { useCallback, useEffect, useRef, useState } from 'react';
import PostBody from './PostBody';
import PostStats from './PostStats';
import { KIND_LABEL, api, newSendKey, personName, post, shortDate, type ConversationDetail, type QueueItem } from './types';

const CLAIM_REFRESH_MS = 3 * 60_000;

/**
 * One conversation: the full post it is under, the messages, who else is on it, and a reply box that goes through
 * the send guard. Typing marks the item as "you are replying" so teammates see it; sending is checked against the
 * version you were reading, so a reply that would cross someone else's never goes out without you confirming.
 */
export default function ConversationView({ id, me, onChanged, onClose, onOpen }: { id: string; me: string; onChanged: () => void; onClose: () => void; onOpen: (item: QueueItem) => void }) {
    const [detail, setDetail] = useState<ConversationDetail | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [text, setText] = useState('');
    const [sending, setSending] = useState(false);
    const [conflict, setConflict] = useState<{ kind: string; message: string } | null>(null);
    const [claimBlocked, setClaimBlocked] = useState<string | null>(null);
    const sendKey = useRef(newSendKey());
    const lastClaim = useRef(0);

    const load = useCallback(async (refresh: boolean) => {
        const res = await api<ConversationDetail>(`/api/os/comms/conversations/${id}${refresh ? '?refresh=1' : ''}`);
        if (!res.ok) return setError(res.error);
        setDetail(res.data);
        setError(null);
    }, [id]);

    // On open, check the thread on Bluesky for anything missed (including replies made in the Bluesky app).
    useEffect(() => {
        let cancelled = false;
        void (async () => {
            const res = await api<ConversationDetail>(`/api/os/comms/conversations/${id}?refresh=1`);
            if (cancelled) return;
            if (!res.ok) return setError(res.error);
            setDetail(res.data);
            setError(null);
        })();
        return () => { cancelled = true; };
    }, [id]);

    // Leaving the conversation with nothing written frees it for others.
    useEffect(() => () => {
        if (lastClaim.current) void post(`/api/os/comms/conversations/${id}`, { action: 'release' });
    }, [id]);

    const claim = async (force = false) => {
        if (!force && Date.now() - lastClaim.current < CLAIM_REFRESH_MS) return;
        lastClaim.current = Date.now();
        const res = await post(`/api/os/comms/conversations/${id}`, { action: 'claim', force });
        if (!res.ok) {
            setClaimBlocked(res.error);
            lastClaim.current = 0;
        } else setClaimBlocked(null);
    };

    const act = async (body: Record<string, unknown>) => {
        const res = await post(`/api/os/comms/conversations/${id}`, body);
        if (!res.ok) return setError(res.error);
        onChanged();
        await load(false);
    };

    const send = async (force = false) => {
        if (!detail) return;
        const report=actionReceipt();
        setSending(true);
        let res: Response | null = null;
        try {
            res = await fetch(`/api/os/comms/conversations/${id}/reply`, {
                method: 'POST',
                cache: 'no-store',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ text, version: detail.version, idempotencyKey: sendKey.current, force }),
            });
        } catch {
            res = null;
        }
        setSending(false);
        const body = res ? ((await res.json().catch(() => ({}))) as { error?: string; conflict?: 'changed' | 'claimed' | 'sending' }) : {};
        report(res?.ok?{success:true,message:'Reply accepted.'}:{success:false,message:body.error||'Reply unconfirmed. Check the conversation.'});
        if (!res?.ok) {
            // A conflict reloads the conversation so the writer sees what changed before deciding.
            setConflict({ kind: body.conflict ?? 'other', message: body.error ?? 'Could not reach Nucleas. Your reply was not sent.' });
            if (body.conflict) await load(false);
            return;
        }
        setText('');
        setConflict(null);
        sendKey.current = newSendKey();
        lastClaim.current = 0;
        onChanged();
        await load(false);
    };

    if (error && !detail) return <section className="flex-1 p-4 text-sm text-amber-400">{error}</section>;
    if (!detail) return <section className="flex-1 p-4 text-sm text-text-secondary">Loading…</section>;
    const { item } = detail;
    const length = [...text].length;
    const someoneElse = item.replying && item.replying.userId !== me ? item.replying : null;

    return (
        <section className="flex-1 min-w-0 flex flex-col min-h-0" aria-label="Conversation">
            <header className={`${styles.readerHeader} px-5 py-3 border-b border-border flex items-start gap-3`}>
                <div className="min-w-0 flex-1">
                    <h2 className="text-base font-semibold truncate leading-tight">
                        {personName(item.contact)}
                        {item.contact.handle && item.contact.displayName ? <span className="ml-2 text-sm text-text-secondary font-normal">@{item.contact.handle}</span> : null}
                    </h2>
                    <p className="mt-1 text-xs text-text-secondary">
                        {KIND_LABEL[item.kind]} on Bluesky · @{item.account} · {item.inboxName}{item.status === 'done' ? ' · Answered' : ''}
                    </p>
                </div>
                <label className="flex items-center gap-2 text-xs text-text-secondary shrink-0">
                    Assign
                    <select
                        aria-label="Assign to"
                        title="Assigning puts this in that person's Needs You"
                        value={item.assignee?.userId ?? ''}
                        onChange={(e) => void act({ action: 'assign', userId: e.target.value || null })}
                        className="h-8 px-2 rounded-md border border-border bg-background-elevated text-[13px] text-text-primary"
                    >
                        <option value="">Nobody</option>
                        {detail.members.map((m) => <option key={m.userId} value={m.userId}>{m.userId === me ? 'Me' : m.name}</option>)}
                    </select>
                </label>
                <button type="button" onClick={onClose} aria-label="Close conversation" title="Close" className={`${styles.action} h-8 w-8 shrink-0`}>✕</button>
            </header>
            {item.assignee ? (
                <p className="px-5 py-2 text-xs border-b border-border bg-primary/5 text-text-secondary">
                    {item.assignee.userId === me ? 'Assigned to you. It is in your Needs You until it is answered.' : `Assigned to ${item.assignee.name}. It is in their Needs You until it is answered.`}
                </p>
            ) : null}
            <div className="flex-1 overflow-y-auto px-5 py-4 space-y-5">
                {detail.post ? (
                    <article className="rounded-lg border border-border bg-background-card p-4 space-y-3" aria-label="Original post">
                        <p className="text-xs text-text-secondary">Original post · @{detail.post.account} · {shortDate(detail.post.publishedAt)}{detail.post.url ? <> · <a href={detail.post.url} target="_blank" rel="noopener noreferrer" className="underline">Open on Bluesky</a></> : null}</p>
                        <PostBody text={detail.post.text} embed={detail.post.embed} url={detail.post.url} />
                        <PostStats stats={detail.post.stats} />
                    </article>
                ) : null}
                <ol className="space-y-3">
                    {detail.messages.map((m) => (
                        <li key={m.id} className={`flex ${m.direction === 'out' ? 'justify-end' : ''}`}>
                            <div className={`min-w-0 max-w-[95%] sm:max-w-[85%] rounded-xl px-4 py-3 ${m.direction === 'out' ? 'bg-background-elevated border border-border' : 'bg-background-card border border-border'}`}>
                                <p className="text-xs text-text-secondary mb-1.5">
                                    {m.direction === 'out' ? (m.sentBy ? `${m.sentBy} via Nucleas` : 'Us, in Bluesky') : personName(m.author)} · {shortDate(m.sentAt)}
                                    {m.url ? <> · <a href={m.url} target="_blank" rel="noopener noreferrer" className="underline">View</a></> : null}
                                </p>
                                <PostBody text={m.text} embed={m.embed} url={m.url} compact />
                            </div>
                        </li>
                    ))}
                </ol>
                {detail.otherConversations.length ? (
                    <aside className="border-t border-border pt-3">
                        <h3 className="text-xs font-semibold text-text-secondary mb-2">Other conversations with {personName(item.contact)}</h3>
                        <ul className="space-y-1">
                            {detail.otherConversations.map((o) => (
                                <li key={o.id}>
                                    <button type="button" onClick={() => onOpen(o)} className="text-left text-[13px] hover:underline">
                                        {KIND_LABEL[o.kind]} · {shortDate(o.lastMessageAt)} · <span className="text-text-secondary">{o.preview.slice(0, 80)}</span>
                                    </button>
                                </li>
                            ))}
                        </ul>
                    </aside>
                ) : null}
            </div>
            <footer className="border-t border-border px-5 py-3 space-y-2">
                {someoneElse && !claimBlocked ? <p className="text-xs text-amber-400">{someoneElse.name} is replying to this right now.</p> : null}
                {claimBlocked ? (
                    <p className="text-xs text-amber-400">
                        {claimBlocked} <button type="button" onClick={() => void claim(true)} className="underline">Take over</button>
                    </p>
                ) : null}
                {conflict ? (
                    <div className="text-xs text-amber-400 space-y-1">
                        <ErrorMessage>{conflict.message}</ErrorMessage>
                        {conflict.kind !== 'sending' && conflict.kind !== 'other' ? (
                            <button type="button" disabled={sending} onClick={() => void send(true)} className="h-7 px-2 rounded border border-amber-400/60 hover:bg-amber-400/10">Send anyway</button>
                        ) : null}
                    </div>
                ) : null}
                {detail.canReply ? (
                    <>
                        <textarea data-voice-draft={id} disabled={sending}
                            value={text}
                            onChange={(e) => { setText(e.target.value); if (e.target.value.trim()) void claim(); }}
                            onFocus={() => { if (text.trim()) void claim(); }}
                            rows={3}
                            placeholder={item.kind === 'dm' ? 'Write a message…' : 'Write a public reply…'}
                            aria-label="Reply"
                            className="w-full rounded-md border border-border bg-background-elevated px-3 py-2 text-sm leading-relaxed focus:outline-none focus:border-primary/60"
                        />
                        <div className="flex items-center justify-between">
                            <span className={`text-xs ${length > detail.replyLimit ? 'text-red-400' : 'text-text-secondary'}`}>{length}/{detail.replyLimit}{item.kind === 'dm' ? '' : ' · posts publicly as the company'}</span>
                            <button type="button" disabled={sending || !text.trim() || length > detail.replyLimit} onClick={() => void send(false)} className="h-9 px-4 rounded-md bg-primary text-[var(--nucleas-ink)] text-sm font-medium disabled:opacity-50">
                                {sending ? 'Sending…' : 'Send'}
                            </button>
                        </div>
                    </>
                ) : (
                    <p className="text-xs text-text-secondary">Replies are off for this account: it needs reconnecting{item.kind === 'dm' ? ', or its app password cannot use direct messages' : ''}.</p>
                )}
                {error ? <p className="text-xs text-amber-400">{error}</p> : null}
            </footer>
        </section>
    );
}
