'use client';

/* eslint-disable @next/next/no-img-element -- avatars come from the platforms' own image hosts */

import styles from './Comms.module.css';
import { CHANNEL_LABEL, KIND_LABEL, personName, shortDate, type FeedEntry, type MailAccount } from './types';

function Avatar({ src, name, color }: { src?: string; name: string; color?: string }) {
    if (src) return <img src={src} alt="" className="w-9 h-9 rounded-full object-cover shrink-0 bg-background-card" loading="lazy" />;
    return (
        <span className="w-9 h-9 rounded-full shrink-0 grid place-items-center text-sm font-semibold text-white" style={{ background: color ?? 'var(--primary)' }} aria-hidden>
            {(name.replace(/^@/, '')[0] ?? '?').toUpperCase()}
        </span>
    );
}

const Pill = ({ children, tone = 'plain' }: { children: React.ReactNode; tone?: 'plain' | 'warn' | 'accent' }) => (
    <span className={`inline-flex items-center h-5 px-1.5 rounded text-[11px] whitespace-nowrap ${tone === 'warn' ? 'bg-amber-400/15 text-amber-300' : tone === 'accent' ? 'bg-primary/15 text-primary' : 'bg-background-card text-text-secondary'}`}>{children}</span>
);

/** One list for social conversations and email threads, newest first. */
export default function FeedList({
    entries,
    selected,
    onSelect,
    me,
    mail,
    hasMore,
    onMore,
    empty,
    onDismiss,
    dismissing,
}: {
    entries: FeedEntry[] | null;
    selected: string | null;
    onSelect: (e: FeedEntry) => void;
    me: string;
    mail: MailAccount[] | null;
    hasMore: boolean;
    onMore: () => void;
    empty: string;
    onDismiss?: (entry: FeedEntry) => void;
    dismissing?: string | null;
}) {
    if (!entries) return <p className="p-6 text-sm text-text-secondary">Loading…</p>;
    if (!entries.length) return <p className="p-6 text-sm text-text-secondary leading-relaxed">{empty}</p>;
    const accounts = new Map((mail ?? []).map((a) => [a.id, a]));

    return (
        <ul className="divide-y divide-border" role="list">
            {entries.map((e) => {
                const active = selected === e.key;
                let name: string, avatar: string | undefined, color: string | undefined, title: string | null, body: string;
                const pills: React.ReactNode[] = [];
                if (e.type === 'social') {
                    const it = e.item;
                    name = personName(it.contact);
                    avatar = it.contact.avatar || undefined;
                    title = null;
                    body = it.preview || '(no text)';
                    pills.push(<Pill key="ch">{CHANNEL_LABEL[it.channel] ?? it.channel} · {KIND_LABEL[it.kind]}</Pill>);
                    if (it.status === 'done') pills.push(<Pill key="done">Answered</Pill>);
                    if (it.assignee) pills.push(<Pill key="as" tone="accent">{it.assignee.userId === me ? 'Assigned to you' : `Assigned to ${it.assignee.name}`}</Pill>);
                    if (it.replying) pills.push(<Pill key="rp" tone="warn">{it.replying.userId === me ? 'You are replying' : `${it.replying.name} is replying`}</Pill>);
                } else {
                    const t = e.thread;
                    const account = accounts.get(t.accountId);
                    name = t.from.name || t.from.email || 'Unknown';
                    color = account?.color || undefined;
                    title = t.subject || '(no subject)';
                    body = t.snippet;
                    pills.push(<Pill key="ch">Email · {account?.label || account?.emailAddress || 'Mailbox'}</Pill>);
                    pills.push(<Pill key="mail-status">{t.unread?'Unread':t.responseStatus==='both'?'Replied & forwarded':t.responseStatus==='forwarded'?'Forwarded':t.responseStatus==='replied'?'Replied':'Read'}</Pill>);
                    if (t.count > 1) pills.push(<Pill key="n">{t.count} messages</Pill>);
                    if (t.triage?.bucket === 'important') pills.push(<Pill key="imp" tone="warn">Important</Pill>);
                }
                return (
                    <li key={e.key}>
                        <button type="button" onClick={() => onSelect(e)} aria-current={active ? 'true' : undefined} className={`w-full text-left px-4 py-3 flex gap-3 ${e.type==='email' ? `${styles.emailRow} ${e.unread?styles.emailUnread:e.thread.responseStatus?styles.emailAnswered:styles.emailRead}` : active ? 'bg-primary/10' : 'hover:bg-background-card/60'}`}>
                            <Avatar src={avatar} name={name} color={color} />
                            <span className="min-w-0 flex-1 space-y-1">
                                <span className="flex items-baseline gap-2">
                                    {e.unread ? <span className="w-2 h-2 rounded-full bg-primary shrink-0 self-center" aria-label="Unread" /> : null}
                                    <span className={`truncate flex-1 text-sm ${e.unread ? 'font-semibold text-text-primary' : 'text-text-primary'}`}>{name}</span>
                                    <span className="text-xs text-text-secondary shrink-0">{shortDate(e.date)}</span>
                                </span>
                                {title ? <span className={`block truncate text-[13px] ${e.unread ? 'font-medium' : ''}`}>{title}</span> : null}
                                <span className="block text-sm leading-relaxed text-text-primary line-clamp-2 break-words">{body}</span>
                                <span className="flex flex-wrap gap-1 pt-0.5">{pills}</span>
                            </span>
                        </button>
                        {onDismiss && <div className="px-4 pb-2 text-right"><button type="button" className={styles.action} disabled={dismissing === e.key} onClick={() => onDismiss(e)} title="Hide from your Needs You until a new message arrives. It remains in its mailbox or social account.">{dismissing === e.key ? 'Dismissing…' : 'Dismiss'}</button></div>}
                    </li>
                );
            })}
            {hasMore ? (
                <li>
                    <button type="button" onClick={onMore} className="w-full py-3 text-[13px] text-text-secondary hover:text-text-primary hover:bg-background-card/60">Load more</button>
                </li>
            ) : null}
        </ul>
    );
}
