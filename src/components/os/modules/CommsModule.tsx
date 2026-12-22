'use client';
import ColumnDivider from './comms/ColumnDivider';
import ErrorMessage from '@/components/os/errors/ErrorMessage';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { visibleInterval } from '@/lib/os/visibleInterval';
import Reader from './mail/Reader';
import styles from './comms/Comms.module.css';
import { useConnectionFinished } from '@/lib/os/desktopConnectionFlow';
import MailAiTools from './mail/MailAiTools';
import ConversationView from './comms/ConversationView';
import FeedList from './comms/FeedList';
import InboxSetup from './comms/InboxSetup';
import PostsView from './comms/PostsView';
import MeetingsModule from './MeetingsModule';
import {useWindowManager} from '@/hooks/os/useWindowManager';
import TeamChatView, { teamLabel, useTeamChat } from './comms/TeamChat';
import Sidebar, { samePlace, sourceLabel } from './comms/Sidebar';
import { api, post, type FeedEntry, type InboxesResponse, type MailAccount, type Place, type QueueItem } from './comms/types';
import type { ThreadSummary } from '@/lib/mail/messages';

const PAGE = 50;

/** The place a link asks for. */
function placeFor(payload?: Record<string, unknown>): Place {
    const view = payload?.view;
    if (view === 'team') return { kind: 'team', ...(payload?.channelId ? { channelId: String(payload.channelId) } : {}) };
    return { kind: view === 'meetings' || view === 'setup' || view === 'email' ? view : 'needs' };
}

interface List<T> { items: T[]; more: boolean }

/** Which lists a place shows, and how to ask for them (without the paging cursor). */
interface Plan {
    title: string;
    subtitle: string;
    social: URLSearchParams | null;
    email: URLSearchParams | null;
    /** Email rows kept from what was fetched (Needs You keeps important unread mail only). */
    emailKeep: (t: ThreadSummary) => boolean;
    empty: string;
}

const socialEntry = (item: QueueItem): FeedEntry => ({ type: 'social', key: `s:${item.id}`, date: item.lastMessageAt, unread: item.unread, item });
const emailEntry = (thread: ThreadSummary): FeedEntry => ({ type: 'email', key: `e:${thread.accountId}:${thread.threadId}`, date: thread.date, unread: thread.unread, thread });
const time = (iso: string) => Date.parse(iso) || 0;

/**
 * Comms: email, social, team chat and meetings in one window. Needs You holds what is waiting on you (items assigned to you, direct
 * messages nobody has taken, important unread email); Feed is everything together with filters; Email and Social list
 * all accounts of that kind and each one on its own. Inboxes are Personal or Team, and the reply box makes sure a
 * social item is only ever answered once.
 */
export default function CommsModule({ payload }: { payload?: Record<string, unknown> }) {
    const [data, setData] = useState<InboxesResponse | null>(null);
    const [mail, setMail] = useState<MailAccount[] | null>(null);
    const [googleConfigured, setGoogleConfigured] = useState(false);
    const [googleRedirectUri, setGoogleRedirectUri] = useState<string | null>(null);
    const [connectionNotice, setConnectionNotice] = useState<{ error: boolean; message: string } | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [place, setPlaceState] = useState<Place>(() => placeFor(payload));
    // Meetings stays open behind the inbox once visited, so reading a message never drops a call.
    const inMeetings = place.kind === 'meetings';
    const [visitedMeetings, setVisitedMeetings] = useState(inMeetings);
    if (inMeetings && !visitedMeetings) setVisitedMeetings(true);
    // A link to another place moves this window there.
    const route = [payload?.view, payload?.channelId, payload?.navigationKey].join(':');
    const [previousRoute, setPreviousRoute] = useState(route);
    const team = useTeamChat();
    const wm = useWindowManager();
    const [search, setSearch] = useState('');
    const [q, setQ] = useState('');
    const [hidden, setHidden] = useState<Set<string>>(() => new Set());
    const [unreadOnly, setUnreadOnly] = useState(false);
    const [social, setSocial] = useState<List<QueueItem> | null>(null);
    const [email, setEmail] = useState<List<ThreadSummary> | null>(null);
    const [selected, setSelected] = useState<FeedEntry | null>(null);
    if (previousRoute !== route) { setPreviousRoute(route); setPlaceState(placeFor(payload)); setSelected(null); }
    useEffect(() => { if (window.nucleasDesktop) document.title = inMeetings ? 'Meetings' : 'Comms'; }, [inMeetings]);
    const [dismissing, setDismissing] = useState<string | null>(null);
    async function dismiss(entry: FeedEntry) {
        if (dismissing) return;
        setDismissing(entry.key);
        const result = await post('/api/os/comms/dismiss', entry.type === 'social'
            ? {type: 'social', id: entry.item.id, through: entry.date}
            : {type: 'email', accountId: entry.thread.accountId, threadId: entry.thread.threadId, through: entry.date});
        setDismissing(null);
        if (!result.ok) { setError(result.error); return; }
        if (entry.type === 'social') {
            setSocial(cur => cur ? {...cur, items: cur.items.filter(i => i.id !== entry.item.id)} : cur);
            setData(cur => cur ? {...cur, needsYou: Math.max(0, cur.needsYou - 1)} : cur);
        } else setEmail(cur => cur ? {...cur, items: cur.items.filter(t => !(t.accountId === entry.thread.accountId && t.threadId === entry.thread.threadId))} : cur);
        setSelected(cur => cur?.key === entry.key ? null : cur);
        refresh();
    }
    const [syncing, setSyncing] = useState(false);
    const [tick, setTick] = useState(0);
    const refresh = useCallback(() => setTick((t) => t + 1), []);
    const restoredUser = useRef(''), restoreSelection = useRef<string|null>(null);
    const listScroll = useRef(0), listNode = useRef<HTMLDivElement|null>(null);


    useConnectionFinished((result) => { setConnectionNotice(result); refresh(); });
    useEffect(() => {
        if (place.kind !== 'setup') return;
        window.addEventListener('focus', refresh);
        const onVisible = () => { if (document.visibilityState === 'visible') refresh(); };
        document.addEventListener('visibilitychange', onVisible);
        return () => { window.removeEventListener('focus', refresh); document.removeEventListener('visibilitychange', onVisible); };
    }, [place.kind, refresh]);

    const setPlace = (p: Place) => {
        if(p.kind==='team'&&p.channelId&&team?.channels.some(c=>c.id===p.channelId&&c.kind==='room')){wm.open('comms',{payload:{view:'meetings',channelId:p.channelId}});return;}
        restoreSelection.current=null;listScroll.current=0;
        setPlaceState(p);
        setSelected(null);
    };

    // Search as you type, without a request per keystroke.
    useEffect(() => {
        const t = setTimeout(() => setQ(search.trim()), 300);
        return () => clearTimeout(t);
    }, [search]);

    useEffect(() => {
        let cancelled = false;
        void (async () => {
            const [inboxes, accounts] = await Promise.all([api<InboxesResponse>('/api/os/comms/inboxes'), api<{ accounts: MailAccount[]; googleConfigured: boolean; googleRedirectUri: string | null }>('/api/os/mail/accounts')]);
            if (cancelled) return;
            if (!inboxes.ok) return setError(inboxes.error);
            if (restoredUser.current !== inboxes.data.me) {
                restoredUser.current = inboxes.data.me;
                try {
                    const saved = JSON.parse(localStorage.getItem(`nucleas.comms.view:${inboxes.data.me}`)||'null');
                    const p=saved?.place;
                    const valid=p&&['needs','feed','email','social','posts','setup'].includes(p.kind)
                        && (!p.accountId || accounts.ok && accounts.data.accounts.some(a=>a.id===p.accountId))
                        && (!p.sourceId || inboxes.data.inboxes.some(i=>i.sources.some(source=>source.id===p.sourceId)));
                    if(valid && !payload?.view) {
                        setPlaceState(p); setSearch(typeof saved.search==='string'?saved.search:'');
                        setUnreadOnly(saved.unreadOnly===true);
                        setHidden(new Set(Array.isArray(saved.hidden)?saved.hidden.filter((v:unknown)=>typeof v==='string'):[]));
                        restoreSelection.current=typeof saved.selected==='string'?saved.selected:null;
                        listScroll.current=Number.isFinite(saved.scroll)?Math.max(0,saved.scroll):0;
                    }
                } catch { /* Invalid or unavailable preferences use the normal initial view. */ }
            }
            setData(inboxes.data);
            // Email needs Mail access; people without it simply do not see the Email section.
            setMail(accounts.ok ? accounts.data.accounts : null);
            setGoogleConfigured(accounts.ok && accounts.data.googleConfigured);
            setGoogleRedirectUri(accounts.ok ? accounts.data.googleRedirectUri : null);
            if (!inboxes.data.inboxes.length && !(accounts.ok && accounts.data.accounts.length)) setPlaceState(current => current.kind === 'meetings' ? current : { kind: 'setup' });
        })();
        return () => { cancelled = true; };
    }, [tick, payload?.view]);

    const sources = useMemo(() => (data?.inboxes ?? []).flatMap((i) => i.sources), [data]);
    const hasEmail = Boolean(mail?.length);

    const plan = useMemo<Plan | null>(() => {
        if (!data || place.kind === 'posts' || place.kind === 'setup' || place.kind === 'team' || place.kind === 'meetings') return null;
        const base = (extra: Record<string, string>) => {
            const p = new URLSearchParams({ limit: String(PAGE), ...extra });
            if (q) p.set('q', q);
            return p;
        };
        const keepAll = () => true;
        switch (place.kind) {
            case 'needs':
                return {
                    title: 'Needs You',
                    subtitle: 'Assigned to you, direct messages nobody has taken, and important unread email.',
                    social: sources.length ? base({ needs: '1' }) : null,
                    email: hasEmail ? base({ view: 'unread', needs: '1' }) : null,
                    emailKeep: (t) => t.triage?.bucket === 'important',
                    empty: q ? 'Nothing here matches that search.' : 'You are all caught up. Anything assigned to you lands here.',
                };
            case 'feed': {
                const shownSources = sources.filter((s) => !hidden.has(`s:${s.id}`));
                const shownMail = (mail ?? []).filter((a) => !hidden.has(`e:${a.id}`));
                const social = shownSources.length ? base({ status: 'all', ...(shownSources.length < sources.length ? { sourceIds: shownSources.map((s) => s.id).join(',') } : {}) }) : null;
                const email = shownMail.length ? base({ view: 'inbox', ...(shownMail.length === 1 && (mail?.length ?? 0) > 1 ? { accountId: shownMail[0].id } : {}) }) : null;
                return {
                    title: 'Feed',
                    subtitle: 'Everything, newest first. Use the filters to mix and match accounts.',
                    social,
                    email,
                    emailKeep: (t) => !hidden.has(`e:${t.accountId}`),
                    empty: q ? 'Nothing here matches that search.' : social || email ? 'Nothing yet. New messages arrive within a few minutes.' : 'Every account is filtered out. Turn one back on above.',
                };
            }
            case 'email': {
                const account = place.accountId ? mail?.find((a) => a.id === place.accountId) : null;
                return {
                    title: (place.folder ? `${{ all: 'All', sent: 'Sent', spam: 'Spam' }[place.folder]} · ` : '') + (account ? account.label || account.emailAddress : 'All email'),
                    subtitle: account ? account.emailAddress : 'Every mailbox together.',
                    social: null,
                    email: base({ view: place.folder ?? 'inbox', ...(place.accountId ? { accountId: place.accountId } : {}) }),
                    emailKeep: keepAll,
                    empty: q ? 'No email matches that search.' : 'No email in this inbox.',
                };
            }
            case 'social': {
                const source = place.sourceId ? sources.find((s) => s.id === place.sourceId) : null;
                return {
                    title: source ? sourceLabel(source) : 'All social',
                    subtitle: source ? 'Replies, mentions, quotes and direct messages for this account.' : 'Replies, mentions, quotes and direct messages from every account.',
                    social: sources.length ? base({ status: 'all', ...(place.sourceId ? { sourceIds: place.sourceId } : {}) }) : null,
                    email: null,
                    emailKeep: keepAll,
                    empty: q ? 'Nothing here matches that search.' : sources.length ? 'Nothing yet. New replies and messages arrive within a few minutes.' : 'Add a Bluesky account to an inbox in Setup to start.',
                };
            }
        }
    }, [data, place, q, sources, mail, hasEmail, hidden]);

    const socialKey = plan?.social?.toString() ?? null;
    const emailKey = plan?.email?.toString() ?? null;

    useEffect(() => {
        let cancelled = false;
        void (async () => {
            const [s, e] = await Promise.all([
                socialKey ? api<{ items: QueueItem[] }>(`/api/os/comms/conversations?${socialKey}`) : null,
                emailKey ? api<{ threads: ThreadSummary[] }>(`/api/os/mail/threads?${emailKey}`) : null,
            ]);
            if (cancelled) return;
            if (s && !s.ok) setError(s.error);
            else if (e && !e.ok) setError(e.error);
            else setError(null);
            setSocial(s?.ok ? { items: s.data.items, more: s.data.items.length >= PAGE } : null);
            setEmail(e?.ok ? { items: e.data.threads, more: e.data.threads.length >= PAGE } : null);
        })();
        return () => { cancelled = true; };
    }, [socialKey, emailKey, tick]);

    // New items arrive through the background sync; look again every minute while the window is visible.
    useEffect(() => visibleInterval(refresh, 60_000), [refresh]);

    const loading = Boolean((socialKey && !social) || (emailKey && !email));
    const entries = useMemo<FeedEntry[] | null>(() => {
        if (!plan || loading) return null;
        const rows = [...(social?.items ?? []).map(socialEntry), ...(email?.items ?? []).filter(plan.emailKeep).map(emailEntry)];
        rows.sort((a, b) => time(b.date) - time(a.date));
        // With two lists merged, only show down to where both are complete, so nothing appears out of order.
        const cut = [social, email].filter((l): l is List<QueueItem> | List<ThreadSummary> => Boolean(l?.more && l.items.length));
        const cutoff = cut.length > 1 ? Math.max(...cut.map((l) => { const last = l.items.at(-1)!; return time('lastMessageAt' in last ? last.lastMessageAt : last.date); })) : 0;
        return rows.filter((r) => time(r.date) >= cutoff && (!unreadOnly || r.unread));
    }, [plan, loading, social, email, unreadOnly]);

    useEffect(() => {
        if (!entries) return;
        if (restoreSelection.current) {
            const restored=entries.find(e=>e.key===restoreSelection.current);
            if(restored) { setSelected(restored);restoreSelection.current=null; }
        }
        if(listNode.current)listNode.current.scrollTop=listScroll.current;
    },[entries]);
    useEffect(() => {
        if(!data || restoredUser.current!==data.me || place.kind==='meetings')return;
        try {localStorage.setItem(`nucleas.comms.view:${data.me}`,JSON.stringify({place,search,unreadOnly,hidden:[...hidden],selected:selected?.key??restoreSelection.current,scroll:listScroll.current}));} catch { /* This window still retains its state. */ }
    },[data,place,search,unreadOnly,hidden,selected]);

    useEffect(() => {
        if(!data?.me)return;
        const saveScroll=()=>{try {const key=`nucleas.comms.view:${data.me}`;const saved=JSON.parse(localStorage.getItem(key)||'{}');localStorage.setItem(key,JSON.stringify({...saved,scroll:listScroll.current}));}catch{/* Optional local preference. */}};
        window.addEventListener('beforeunload',saveScroll);
        return ()=>{saveScroll();window.removeEventListener('beforeunload',saveScroll);};
    },[data?.me]);

    const loadMore = async () => {
        const lastSocial = social?.more ? social.items.at(-1) : undefined;
        const lastEmail = email?.more ? email.items.at(-1) : undefined;
        const [s, e] = await Promise.all([
            lastSocial && socialKey ? api<{ items: QueueItem[] }>(`/api/os/comms/conversations?${socialKey}&before=${encodeURIComponent(lastSocial.lastMessageAt)}`) : null,
            lastEmail && emailKey ? api<{ threads: ThreadSummary[] }>(`/api/os/mail/threads?${emailKey}&before=${encodeURIComponent(lastEmail.date)}`) : null,
        ]);
        if (s?.ok) setSocial((cur) => ({ items: [...(cur?.items ?? []), ...s.data.items], more: s.data.items.length >= PAGE }));
        if (e?.ok) setEmail((cur) => ({ items: [...(cur?.items ?? []), ...e.data.threads], more: e.data.threads.length >= PAGE }));
        if (s && !s.ok) setError(s.error);
        if (e && !e.ok) setError(e.error);
    };

    const syncNow = async () => {
        if (syncing) return;
        setSyncing(true);
        const [s, e] = await Promise.all([post<{ failed: string[] }>('/api/os/comms/sync', {}), mail ? post<{ failed: string[] }>('/api/os/mail/sync', {}) : null]);
        setSyncing(false);
        const failed = [s, e].flatMap((r) => (!r ? [] : r.ok ? r.data.failed : [r.error]));
        setError(failed[0] ?? null);
        refresh();
    };

    const toggle = (key: string) => setHidden((cur) => {
        const next = new Set(cur);
        if (next.has(key)) next.delete(key);
        else next.add(key);
        return next;
    });

    if (!data && !visitedMeetings) return <div className="p-6 text-sm text-text-secondary">{error ? <ErrorMessage>{error}</ErrorMessage> : 'Loading…'}</div>;

    const mobilePlaces: { label: string; place: Place }[] = [
        { label: `Needs You${data?.needsYou ? ` (${data.needsYou})` : ''}`, place: { kind: 'needs' } },
        { label: 'Feed', place: { kind: 'feed' } },
        ...(mail ? [{ label: 'All email', place: { kind: 'email' } as Place }, ...mail.map((a) => ({ label: `  ${a.label || a.emailAddress}`, place: { kind: 'email', accountId: a.id } as Place }))] : []),
        ...(mail ?? []).flatMap(a => (['all', 'sent', 'spam'] as const).map(folder => ({label: `${{all: 'All', sent: 'Sent', spam: 'Spam'}[folder]} · ${a.label || a.emailAddress}`, place: {kind: 'email', accountId: a.id, folder} as Place}))),
        { label: 'All social', place: { kind: 'social' } },
        ...sources.map((s) => ({ label: `  ${sourceLabel(s)}`, place: { kind: 'social', sourceId: s.id } as Place })),
        { label: 'Our posts', place: { kind: 'posts' } },
        { label: 'Meetings', place: { kind: 'meetings' } },
        { label: 'Team chat', place: { kind: 'team' } },
        ...(team?.channels ?? []).map(c => ({ label: `  ${teamLabel(c, team!)}${c.unread ? ' •' : ''}`, place: { kind: 'team', channelId: c.id } as Place })),
        { label: 'Setup', place: { kind: 'setup' } },
    ];
    const mobileIndex = Math.max(0, mobilePlaces.findIndex((m) => samePlace(m.place, place)));
    const chip = (key: string, label: string, color: string) => {
        const on = !hidden.has(key);
        return (
            <button key={key} type="button" aria-pressed={on} onClick={() => toggle(key)} className={`inline-flex items-center gap-1.5 h-7 px-2.5 rounded-full border text-xs ${on ? 'border-primary/50 bg-primary/10 text-text-primary' : 'border-border text-text-secondary line-through opacity-70'}`}>
                <span className="w-2 h-2 rounded-full" style={{ background: color }} aria-hidden />
                {label}
            </button>
        );
    };

    return (
        <div data-comms-layout className={`${styles.root} h-full flex min-h-0 text-text-primary`}>
            {data && <Sidebar key={data.me} team={team} data={data} mail={mail} place={place} onPlace={setPlace} syncing={syncing} onSync={() => void syncNow()} error={error} />}

            <div className="flex-1 min-w-0 flex flex-col min-h-0">
                <div className={`${styles.mobileNav} sm:hidden p-2 border-b border-border`}>
                    <select aria-label="Show" value={mobileIndex} onChange={(e) => setPlace(mobilePlaces[Number(e.target.value)].place)} className="w-full h-9 px-2 rounded-md border border-border bg-background-elevated text-sm">
                        {mobilePlaces.map((m, i) => <option key={i} value={i}>{m.label}</option>)}
                    </select>
                </div>

                {visitedMeetings && <div hidden={!inMeetings} className="min-h-0 flex-1 overflow-hidden"><MeetingsModule /></div>}
                {inMeetings ? null : !data ? <div className="p-6 text-sm text-text-secondary">{error ? <ErrorMessage>{error}</ErrorMessage> : 'Loading…'}</div> : place.kind === 'team' ? (
                    <TeamChatView data={team} channelId={place.channelId} onOpen={channelId => setPlace({ kind: 'team', ...(channelId ? { channelId } : {}) })} />
                ) : place.kind === 'setup' ? (
                    <InboxSetup data={data} mail={mail} googleConfigured={googleConfigured} googleRedirectUri={googleRedirectUri} notice={connectionNotice} onChanged={refresh} />
                ) : place.kind === 'posts' && !selected ? (
                    <PostsView userId={data.me} inboxId={null} tick={tick} onOpenConversation={(item) => setSelected(socialEntry(item))} />
                ) : (
                    <div className="flex-1 flex min-h-0">
                        {plan ? (
                            <div className={`${styles.messageList} ${selected ? styles.selectedList : ''} flex shrink-0 border-r border-border flex-col min-h-0`}>
                                <div className="px-4 pt-3 pb-3 border-b border-border space-y-2.5">
                                    <div>
                                        <h2 className="text-base font-semibold leading-tight">{plan.title}</h2>
                                        <p className="text-xs text-text-secondary mt-0.5">{plan.subtitle}</p>
                                    </div>
                                    <input
                                        type="search"
                                        value={search}
                                        onChange={(e) => setSearch(e.target.value)}
                                        placeholder="Search names, handles and messages"
                                        aria-label="Search"
                                        className="w-full h-9 px-3 rounded-md border border-border bg-background-elevated text-sm placeholder:text-text-secondary/70 focus:outline-none focus:border-primary/60"
                                    />
                                    {place.kind === 'feed' ? (
                                        <details><summary className="cursor-pointer text-sm">Filters{unreadOnly || hidden.size ? " · active" : ""}</summary><div className="mt-2 flex flex-wrap gap-1.5" aria-label="Filters">
                                            <button type="button" aria-pressed={unreadOnly} onClick={() => setUnreadOnly((v) => !v)} className={`h-7 px-2.5 rounded-full border text-xs ${unreadOnly ? 'border-primary bg-primary text-[var(--nucleas-ink)]' : 'border-border text-text-secondary hover:text-text-primary'}`}>Unread only</button>
                                            {(mail ?? []).map((a) => chip(`e:${a.id}`, a.label || a.emailAddress, a.color || 'var(--primary)'))}
                                            {sources.map((s) => chip(`s:${s.id}`, sourceLabel(s), '#1185fe'))}
                                        </div></details>
                                    ) : null}
                                </div>
                                <div ref={listNode} className="flex-1 overflow-y-auto" onScroll={e=>{listScroll.current=e.currentTarget.scrollTop;}}>
                                    <FeedList onDismiss={place.kind === 'needs' ? entry => void dismiss(entry) : undefined} dismissing={dismissing} entries={entries} selected={selected?.key ?? null} onSelect={setSelected} me={data.me} mail={mail} hasMore={Boolean(social?.more || email?.more)} onMore={() => void loadMore()} empty={plan.empty} />
                                </div>
                            </div>
                        ) : null}
                        {plan && <ColumnDivider userId={data.me}/>}
                        {selected?.type === 'social' ? (
                            <ConversationView key={selected.key} id={selected.item.id} me={data.me} onChanged={refresh} onClose={() => setSelected(null)} onOpen={(o) => setSelected(socialEntry(o))} />
                        ) : selected?.type === 'email' && mail ? (
                            <Reader key={selected.key} thread={selected.thread} accounts={mail} onChanged={() => refresh()} onClose={() => setSelected(null)} aiTools={(ctx) => <MailAiTools {...ctx} />} />
                        ) : plan ? (
                            <div className="comms-empty flex-1 flex items-center justify-center text-sm text-text-secondary"><strong className="text-lg font-medium text-text-primary">Room to focus</strong><span>Select a message to read, reply, or turn it into work.</span></div>
                        ) : null}
                    </div>
                )}
            </div>
        </div>
    );
}
