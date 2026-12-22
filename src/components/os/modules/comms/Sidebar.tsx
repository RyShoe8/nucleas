'use client';
import ErrorMessage from '@/components/os/errors/ErrorMessage';

import styles from './Comms.module.css';

import { useEffect, useState, type ReactNode, type ButtonHTMLAttributes } from 'react';
import { teamLabel, type TeamChatData } from './TeamChat';
import { CHANNEL_LABEL, type InboxesResponse, type MailAccount, type Place, type Source } from './types';

export const samePlace = (a: Place, b: Place) =>
    a.kind === b.kind && (a as { folder?: string }).folder === (b as { folder?: string }).folder && (a as { accountId?: string }).accountId === (b as { accountId?: string }).accountId && (a as { sourceId?: string }).sourceId === (b as { sourceId?: string }).sourceId && (a as { channelId?: string }).channelId === (b as { channelId?: string }).channelId;

function Row({ active, onClick, icon, label, hint, count, strong, indent, reorder }: { active: boolean; onClick: () => void; icon?: ReactNode; label: string; hint?: string; count?: number; strong?: boolean; indent?: boolean; reorder?: ButtonHTMLAttributes<HTMLButtonElement> }) {
    return (
        <button
            type="button"
            {...reorder}
            onClick={onClick}
            aria-current={active ? 'page' : undefined}
            title={hint ? `${label} · ${hint}` : label}
            className={`w-full flex items-center gap-2 rounded-md text-left text-sm h-9 ${indent ? 'pl-7 pr-2' : 'px-2'} ${active ? 'bg-primary/15 text-text-primary font-medium' : 'text-text-secondary hover:bg-background-card hover:text-text-primary'}`}
        >
            {reorder && <span className="text-text-secondary cursor-grab" aria-hidden>⠿</span>}
            {icon ? <span className="w-4 shrink-0 flex justify-center" aria-hidden>{icon}</span> : null}
            <span className="truncate flex-1">{label}</span>
            {count ? (
                <span className={`shrink-0 min-w-5 h-5 px-1.5 rounded-full text-[11px] leading-5 text-center ${strong ? 'bg-primary text-[var(--nucleas-ink)] font-semibold' : 'bg-background-card text-text-secondary'}`}>{count > 99 ? '99+' : count}</span>
            ) : null}
        </button>
    );
}

const Heading = ({ children }: { children: ReactNode }) => <p className="px-2 pt-4 pb-1 text-[11px] font-semibold uppercase tracking-wider text-text-secondary">{children}</p>;

const Dot = ({ color }: { color: string }) => <span className="block w-2 h-2 rounded-full" style={{ background: color }} />;

export function sourceLabel(s: Source) {
    return s.handle ? `@${s.handle}` : s.displayName || CHANNEL_LABEL[s.channel] || 'Account';
}

/**
 * The Comms sidebar, top to bottom: Needs You, Feed, Email (all, then each mailbox), Team (meetings, then chat), Social (all, then each account,
 * then our posts), Sync now and Setup.
 */
export default function Sidebar({
    data,
    mail,
    place,
    onPlace,
    syncing,
    onSync,
    error,
    team,
}: {
    team: TeamChatData | null;
    data: InboxesResponse;
    mail: MailAccount[] | null;
    place: Place;
    onPlace: (p: Place) => void;
    syncing: boolean;
    onSync: () => void;
    error: string | null;
}) {
    const storageKey = `nucleas.comms.order:${data.me}`;
    const folderStorageKey = `nucleas.comms.folders:${data.me}`;
    const [expanded, setExpanded] = useState<Record<string, boolean>>({});
    useEffect(() => {
        try {
            const saved = JSON.parse(localStorage.getItem(folderStorageKey) || '{}');
            setExpanded(Object.fromEntries(Object.entries(saved).filter(([, value]) => typeof value === 'boolean')) as Record<string, boolean>);
        } catch { setExpanded({}); }
    }, [folderStorageKey]);
    const toggleFolders = (id: string, open: boolean) => {
        const next = { ...expanded, [id]: !open };
        setExpanded(next);
        try { localStorage.setItem(folderStorageKey, JSON.stringify(next)); } catch { /* Still works for this session. */ }
    };
    const [order,setOrder] = useState<Record<string,string[]>>(() => {
        try { const v=JSON.parse(localStorage.getItem(storageKey)||'{}'); return Object.fromEntries(['email','social'].map(k=>[k,Array.isArray(v?.[k])?v[k].filter((x:unknown)=>typeof x==='string'):[]])); } catch { return {}; }
    });
    const [drag,setDrag] = useState<{kind:string;id:string}|null>(null);
    const sort = <T,>(items:T[],kind:string,id:(item:T)=>string) => [...items].sort((a,b)=>{
        const rank=(item:T)=>{const n=(order[kind]??[]).indexOf(id(item));return n<0?Number.MAX_SAFE_INTEGER:n;};
        return rank(a)-rank(b);
    });
    const move = (kind:string,from:string,to:string,ids:string[]) => {
        if(from===to||!ids.includes(from)||!ids.includes(to))return;
        const next=[...ids]; next.splice(next.indexOf(from),1);next.splice(ids.indexOf(to),0,from);
        const updated={...order,[kind]:next};setOrder(updated);
        try {localStorage.setItem(storageKey,JSON.stringify(updated));} catch { /* Ordering still works for this session. */ }
    };
    const reorder = (kind:string,id:string,ids:string[]):ButtonHTMLAttributes<HTMLButtonElement> => ({
        draggable:true,
        onDragStart:e=>{setDrag({kind,id});e.dataTransfer.effectAllowed='move';e.dataTransfer.setData('text/plain',id);},
        onDragOver:e=>{if(drag?.kind===kind){e.preventDefault();e.dataTransfer.dropEffect='move';}},
        onDrop:e=>{e.preventDefault();if(drag?.kind===kind)move(kind,drag.id,id,ids);setDrag(null);},
        onDragEnd:()=>setDrag(null),
        onKeyDown:e=>{if(e.altKey&&['ArrowUp','ArrowDown'].includes(e.key)){e.preventDefault();const to=ids[ids.indexOf(id)+(e.key==='ArrowUp'?-1:1)];if(to)move(kind,id,to,ids);}},
        'aria-description':'Drag to reorder. Or hold Alt and press Up or Down.'
    });
    const orderedMail = sort(mail??[],'email',a=>a.id);
    const sources = sort(data.inboxes.flatMap((i) => i.sources.map((s) => ({ source: s, inbox: i.name }))), 'social',s=>s.source.id);
    const manyInboxes = data.inboxes.length > 1;
    const go = (p: Place) => () => onPlace(p);
    const at = (p: Place) => samePlace(place, p);
    const mailUnread = (mail ?? []).reduce((n, a) => n + a.unread, 0);
    const socialOpen = sources.reduce((n, s) => n + s.source.open, 0);

    return (
        <nav className={`${styles.sidebar} w-60 shrink-0 border-r border-border hidden sm:flex flex-col min-h-0`} aria-label="Comms">
            <div className="flex-1 overflow-y-auto p-2">
                <Row active={at({ kind: 'needs' })} onClick={go({ kind: 'needs' })} icon="⚑" label="Needs You" count={data.needsYou} strong />
                <Row active={at({ kind: 'feed' })} onClick={go({ kind: 'feed' })} icon="≡" label="Feed" />

                {mail ? (
                    <>
                        <Heading>Email</Heading>
                        <Row active={at({ kind: 'email' })} onClick={go({ kind: 'email' })} icon="✉" label="All email" count={mailUnread} />
                        {orderedMail.map((a) => {
                            const open = expanded[a.id] ?? (place.kind === 'email' && place.accountId === a.id && Boolean(place.folder));
                            const foldersId = `comms-folders-${a.id}`;
                            return <div key={a.id}>
                                <div className="flex items-center min-w-0">
                                    <button type="button" aria-expanded={open} aria-controls={foldersId} aria-label={`${open ? 'Collapse' : 'Expand'} folders for ${a.label || a.emailAddress}`} onClick={() => toggleFolders(a.id, open)} className="shrink-0 w-6 h-9 rounded text-text-secondary hover:text-text-primary hover:bg-background-card focus-visible:outline focus-visible:outline-primary">
                                        <svg width="14" height="14" viewBox="0 0 16 16" fill="none" className={`mx-auto transition-transform motion-reduce:transition-none ${open ? 'rotate-90' : ''}`} aria-hidden="true"><path d="m6 4 4 4-4 4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg>
                                    </button>
                                    <div className="min-w-0 flex-1"><Row reorder={reorder('email',a.id,orderedMail.map(a=>a.id))} active={at({ kind: 'email', accountId: a.id })} onClick={go({ kind: 'email', accountId: a.id })} icon={<Dot color={a.color || 'var(--primary)'} />} label={a.label || a.emailAddress} hint={a.emailAddress} count={a.unread} /></div>
                                </div>
                                <div id={foldersId} hidden={!open} className="ml-5 border-l border-border pl-1">
                                    {(['all', 'sent', 'spam'] as const).map(folder => <Row key={folder} indent active={at({ kind: 'email', accountId: a.id, folder })} onClick={go({ kind: 'email', accountId: a.id, folder })} label={{ all: 'All', sent: 'Sent', spam: 'Spam' }[folder]} hint={folder === 'all' ? `${a.emailAddress} · Includes archived mail, updates and promotions; excludes spam and trash` : a.emailAddress} />)}
                                </div>
                            </div>;
                        })}
                        {!mail.length ? <button type="button" onClick={go({ kind: 'setup' })} className={styles.action}>Connect Gmail</button> : null}
                    </>
                ) : null}

                <Heading>Team</Heading>
                <Row active={at({ kind: 'meetings' })} onClick={go({ kind: 'meetings' })} icon="◉" label="Meetings" />
                <Row active={at({ kind: 'team' })} onClick={go({ kind: 'team' })} icon="+" label="Channels and people" />
                {team?.channels.map(c => <Row key={c.id} indent active={at({ kind: 'team', channelId: c.id })} onClick={go({ kind: 'team', channelId: c.id })} label={teamLabel(c, team)} count={c.unread ? 1 : undefined} strong={c.unread} hint={c.unread ? 'New messages' : undefined} />)}

                <Heading>Social</Heading>
                <Row active={at({ kind: 'social' })} onClick={go({ kind: 'social' })} icon="◎" label="All social" count={socialOpen} />
                {sources.map(({ source, inbox }) => (
                    <Row
                        key={source.id}
                        reorder={reorder('social',source.id,sources.map(s=>s.source.id))}
                        indent
                        active={at({ kind: 'social', sourceId: source.id })}
                        onClick={go({ kind: 'social', sourceId: source.id })}
                        icon={<Dot color={source.needsReauth ? '#f59e0b' : '#1185fe'} />}
                        label={sourceLabel(source)}
                        hint={`${CHANNEL_LABEL[source.channel] ?? source.channel}${manyInboxes ? ` · ${inbox}` : ''}${source.needsReauth ? ' · needs reconnecting' : ''}`}
                        count={source.open}
                    />
                ))}
                <Row indent active={at({ kind: 'posts' })} onClick={go({ kind: 'posts' })} label="Our posts" />
                {!sources.length ? <p className="px-2 py-1 text-xs text-text-secondary">No social accounts yet. Add one in Setup.</p> : null}
            </div>

            <div className="border-t border-border p-2 space-y-1">
                <Row active={false} onClick={onSync} icon="↻" label={syncing ? 'Syncing…' : 'Sync now'} />
                <Row active={at({ kind: 'setup' })} onClick={go({ kind: 'setup' })} icon="⚙" label="Setup" />
                {error ? <ErrorMessage className="px-2 pt-1 text-[11px] leading-snug text-amber-400">{error}</ErrorMessage> : null}
            </div>
        </nav>
    );
}
