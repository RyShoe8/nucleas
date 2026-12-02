'use client';

import { useCallback, useEffect, useState } from 'react';
import { visibleInterval } from '@/lib/os/visibleInterval';
import ConversationView from './comms/ConversationView';
import InboxSetup from './comms/InboxSetup';
import PostsView from './comms/PostsView';
import { KIND_LABEL, api, personName, post, shortDate, type InboxesResponse, type QueueItem } from './comms/types';

type Tab = 'queue' | 'posts' | 'setup';
interface Filter { inboxId: string | null; status: 'open' | 'done'; assigned: '' | 'me' | 'unassigned'; kind: '' | 'dm' | 'public'; companyId: string }

const PAGE = 50;

/**
 * Comms: replies, mentions and direct messages from the company accounts in one queue, and our own posts with their
 * comments. Inboxes are Personal or Team; Team inboxes are shared, and the reply box makes sure an item is only ever
 * answered once.
 */
export default function CommsModule() {
    const [data, setData] = useState<InboxesResponse | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [tab, setTab] = useState<Tab>('queue');
    const [filter, setFilter] = useState<Filter>({ inboxId: null, status: 'open', assigned: '', kind: '', companyId: '' });
    const [items, setItems] = useState<QueueItem[] | null>(null);
    const [hasMore, setHasMore] = useState(false);
    const [selected, setSelected] = useState<string | null>(null);
    const [syncing, setSyncing] = useState(false);
    const [tick, setTick] = useState(0);
    const refresh = useCallback(() => setTick((t) => t + 1), []);

    const queueUrl = useCallback((before?: string) => {
        const p = new URLSearchParams({ status: filter.status, limit: String(PAGE) });
        if (filter.inboxId) p.set('inboxId', filter.inboxId);
        if (filter.assigned) p.set('assigned', filter.assigned);
        if (filter.kind) p.set('kind', filter.kind);
        if (filter.companyId) p.set('companyId', filter.companyId);
        if (before) p.set('before', before);
        return `/api/os/comms/conversations?${p.toString()}`;
    }, [filter]);

    useEffect(() => {
        let cancelled = false;
        void (async () => {
            const res = await api<InboxesResponse>('/api/os/comms/inboxes');
            if (cancelled) return;
            if (!res.ok) return setError(res.error);
            setData(res.data);
            if (!res.data.inboxes.length) setTab('setup');
        })();
        return () => { cancelled = true; };
    }, [tick]);

    useEffect(() => {
        if (tab !== 'queue') return;
        let cancelled = false;
        void (async () => {
            const res = await api<{ items: QueueItem[] }>(queueUrl());
            if (cancelled) return;
            if (!res.ok) return setError(res.error);
            setItems(res.data.items);
            setHasMore(res.data.items.length >= PAGE);
            setError(null);
        })();
        return () => { cancelled = true; };
    }, [queueUrl, tab, tick]);

    // New items arrive through the 5-minute background sync; look again every minute while the window is visible.
    useEffect(() => visibleInterval(refresh, 60_000), [refresh]);

    const loadMore = async () => {
        const last = items?.at(-1);
        if (!last) return;
        const res = await api<{ items: QueueItem[] }>(queueUrl(last.lastMessageAt));
        if (!res.ok) return setError(res.error);
        setItems((cur) => [...(cur ?? []), ...res.data.items]);
        setHasMore(res.data.items.length >= PAGE);
    };

    const syncNow = async () => {
        setSyncing(true);
        const res = await post<{ failed: string[] }>('/api/os/comms/sync', {});
        setSyncing(false);
        if (!res.ok) setError(res.error);
        else if (res.data.failed.length) setError(res.data.failed[0]);
        refresh();
    };

    if (!data) return <div className="p-4 text-sm text-text-secondary">{error ?? 'Loading…'}</div>;
    const companies = new Map(data.companies.map((c) => [c.id, c.name]));
    const totalOpen = data.inboxes.reduce((n, i) => n + i.open, 0);

    return (
        <div className="h-full flex min-h-0 text-text-primary">
            <nav className="w-52 shrink-0 border-r border-border p-2 space-y-3 overflow-y-auto hidden sm:block" aria-label="Inboxes">
                <div className="space-y-0.5">
                    {(['queue', 'posts', 'setup'] as Tab[]).map((t) => (
                        <button key={t} type="button" onClick={() => { setTab(t); setSelected(null); }} className={`w-full text-left px-2 h-7 rounded text-[13px] ${tab === t ? 'bg-primary/10 text-primary' : 'hover:bg-background-card'}`}>
                            {t === 'queue' ? `Queue${totalOpen ? ` (${totalOpen})` : ''}` : t === 'posts' ? 'Our posts' : 'Setup'}
                        </button>
                    ))}
                </div>
                <div className="space-y-0.5">
                    <p className="px-2 text-[11px] uppercase tracking-wide text-text-secondary">Inboxes</p>
                    <button type="button" onClick={() => { setFilter((f) => ({ ...f, inboxId: null })); setSelected(null); }} className={`w-full text-left px-2 h-7 rounded text-[13px] ${!filter.inboxId ? 'bg-background-card font-medium' : 'hover:bg-background-card'}`}>All my inboxes</button>
                    {data.inboxes.map((i) => (
                        <button key={i.id} type="button" onClick={() => { setFilter((f) => ({ ...f, inboxId: i.id })); setSelected(null); }} className={`w-full text-left px-2 h-7 rounded text-[13px] flex items-center gap-1 ${filter.inboxId === i.id ? 'bg-background-card font-medium' : 'hover:bg-background-card'}`}>
                            <span className="truncate flex-1">{i.name}</span>
                            <span className="text-[10px] text-text-secondary">{i.kind === 'personal' ? 'Personal' : 'Team'}</span>
                            {i.open ? <span className="text-[11px] text-text-secondary">{i.open}</span> : null}
                        </button>
                    ))}
                    {!data.inboxes.length ? <p className="px-2 text-xs text-text-secondary">No inboxes yet. Open Setup.</p> : null}
                </div>
                <button type="button" disabled={syncing} onClick={() => void syncNow()} className="w-full h-7 rounded border border-border text-xs hover:bg-background-card disabled:opacity-50">{syncing ? 'Syncing…' : 'Sync now'}</button>
                {error ? <p className="px-1 text-[11px] text-amber-400">{error}</p> : null}
            </nav>

            {tab === 'setup' ? (
                <InboxSetup data={data} onChanged={refresh} />
            ) : tab === 'posts' && !selected ? (
                <PostsView inboxId={filter.inboxId} tick={tick} onOpenConversation={(c) => setSelected(c.id)} />
            ) : (
                <>
                    {tab === 'queue' ? (
                        <div className={`${selected ? 'w-80 hidden md:flex' : 'flex-1 flex'} shrink-0 border-r border-border flex-col min-h-0`}>
                            <div className="p-2 border-b border-border flex flex-wrap gap-1">
                                <select aria-label="Status" value={filter.status} onChange={(e) => setFilter((f) => ({ ...f, status: e.target.value as Filter['status'] }))} className="h-7 px-1 rounded border border-border bg-background-elevated text-xs">
                                    <option value="open">Open</option>
                                    <option value="done">Done</option>
                                </select>
                                <select aria-label="Assigned" value={filter.assigned} onChange={(e) => setFilter((f) => ({ ...f, assigned: e.target.value as Filter['assigned'] }))} className="h-7 px-1 rounded border border-border bg-background-elevated text-xs">
                                    <option value="">Anyone</option>
                                    <option value="me">Assigned to me</option>
                                    <option value="unassigned">Unassigned</option>
                                </select>
                                <select aria-label="Kind" value={filter.kind} onChange={(e) => setFilter((f) => ({ ...f, kind: e.target.value as Filter['kind'] }))} className="h-7 px-1 rounded border border-border bg-background-elevated text-xs">
                                    <option value="">Replies and DMs</option>
                                    <option value="public">Replies, mentions, quotes</option>
                                    <option value="dm">Direct messages</option>
                                </select>
                                {data.companies.length > 1 ? (
                                    <select aria-label="Company" value={filter.companyId} onChange={(e) => setFilter((f) => ({ ...f, companyId: e.target.value }))} className="h-7 px-1 rounded border border-border bg-background-elevated text-xs">
                                        <option value="">All companies</option>
                                        {data.companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                                    </select>
                                ) : null}
                            </div>
                            <div className="flex-1 overflow-y-auto">
                                {!items ? (
                                    <p className="p-4 text-sm text-text-secondary">Loading…</p>
                                ) : !items.length ? (
                                    <p className="p-4 text-sm text-text-secondary">{data.inboxes.some((i) => i.sources.length) ? (filter.status === 'open' ? 'Nothing waiting. New replies and messages arrive within a few minutes.' : 'Nothing marked done yet.') : 'Add a Bluesky account to an inbox in Setup to start.'}</p>
                                ) : (
                                    <ul className="divide-y divide-border" role="list">
                                        {items.map((it) => (
                                            <li key={it.id}>
                                                <button type="button" onClick={() => setSelected(it.id)} className={`w-full text-left px-3 py-2 ${selected === it.id ? 'bg-primary/10' : 'hover:bg-background-card'}`}>
                                                    <span className="flex items-baseline gap-2">
                                                        <span className="mt-1 w-2 h-2 rounded-full shrink-0" style={{ background: it.unread ? 'var(--primary)' : 'transparent' }} aria-label={it.unread ? 'Unread' : undefined} />
                                                        <span className={`truncate text-[13px] flex-1 ${it.unread ? 'font-semibold' : 'text-text-secondary'}`}>{personName(it.contact)}</span>
                                                        <span className="text-[11px] text-text-secondary shrink-0">{shortDate(it.lastMessageAt)}</span>
                                                    </span>
                                                    <span className="block pl-4 text-xs text-text-secondary truncate">{it.preview || '(no text)'}</span>
                                                    <span className="block pl-4 text-[10px] text-text-secondary truncate">
                                                        {KIND_LABEL[it.kind]} · @{it.account}{it.companyId && companies.get(it.companyId) ? ` · ${companies.get(it.companyId)}` : ''}
                                                        {it.assignee ? ` · ${it.assignee.userId === data.me ? 'You' : it.assignee.name}` : ''}
                                                        {it.replying ? <span className="text-amber-400"> · {it.replying.userId === data.me ? 'You are' : `${it.replying.name} is`} replying</span> : null}
                                                    </span>
                                                </button>
                                            </li>
                                        ))}
                                        {hasMore ? <li><button type="button" onClick={() => void loadMore()} className="w-full py-2 text-xs text-text-secondary hover:underline">Load more</button></li> : null}
                                    </ul>
                                )}
                            </div>
                        </div>
                    ) : null}
                    {selected ? (
                        <ConversationView key={selected} id={selected} me={data.me} onChanged={refresh} onClose={() => setSelected(null)} onOpen={(o) => setSelected(o.id)} />
                    ) : (
                        <div className="flex-1 hidden md:flex items-center justify-center text-sm text-text-secondary">Select a conversation</div>
                    )}
                </>
            )}
        </div>
    );
}
