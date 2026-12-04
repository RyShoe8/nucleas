'use client';
import ColumnDivider from './ColumnDivider';
import ErrorMessage from '@/components/os/errors/ErrorMessage';

import styles from './Comms.module.css';

import { useEffect, useState } from 'react';
import PostBody from './PostBody';
import PostStats from './PostStats';
import { api, personName, shortDate, type Post, type QueueItem } from './types';

/** Our published posts with their numbers and unread-comment badges; a post opens in full with its commenters. */
export default function PostsView({ userId, inboxId, tick, onOpenConversation }: { userId:string; inboxId: string | null; tick: number; onOpenConversation: (item: QueueItem) => void }) {
    const [posts, setPosts] = useState<Post[] | null>(null);
    const [open, setOpen] = useState<{ post: Post; conversations: QueueItem[] } | null>(null);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        let cancelled = false;
        void (async () => {
            const res = await api<{ posts: Post[] }>(`/api/os/comms/posts${inboxId ? `?inboxId=${inboxId}` : ''}`);
            if (cancelled) return;
            if (!res.ok) return setError(res.error);
            setPosts(res.data.posts);
        })();
        return () => { cancelled = true; };
    }, [inboxId, tick]);

    const openPost = async (p: Post) => {
        const res = await api<{ post: Post; conversations: QueueItem[] }>(`/api/os/comms/posts/${p.id}`);
        if (!res.ok) return setError(res.error);
        setOpen(res.data);
    };

    const detail = open ? (
            <div className="flex-1 min-w-0 overflow-y-auto px-5 py-4 space-y-5">
                <button type="button" onClick={() => setOpen(null)} className={styles.action}>← All posts</button>
                <article className="rounded-lg border border-border bg-background-card p-4 space-y-3">
                    <p className="text-xs text-text-secondary">@{open.post.account} · {shortDate(open.post.publishedAt)}{open.post.url ? <> · <a href={open.post.url} target="_blank" rel="noopener noreferrer" className="underline">Open on Bluesky</a></> : null}</p>
                    <PostBody text={open.post.text} embed={open.post.embed} url={open.post.url} />
                    <PostStats stats={open.post.stats} />
                </article>
                <section>
                    <h3 className="text-sm font-semibold mb-2">Comments ({open.conversations.length})</h3>
                    {open.conversations.length ? (
                        <ul className="divide-y divide-border border border-border rounded-lg">
                            {open.conversations.map((c) => (
                                <li key={c.id}>
                                    <button type="button" onClick={() => onOpenConversation(c)} className="w-full text-left px-4 py-3 hover:bg-background-card/60">
                                        <span className={`text-sm ${c.unread ? 'font-semibold' : ''}`}>{personName(c.contact)}</span>
                                        <span className="text-xs text-text-secondary"> · {shortDate(c.lastMessageAt)} · {c.status === 'done' ? 'Answered' : 'Open'}{c.replying ? ` · ${c.replying.name} replying` : ''}</span>
                                        <span className="block mt-1 text-sm text-text-primary line-clamp-2">{c.preview}</span>
                                    </button>
                                </li>
                            ))}
                        </ul>
                    ) : (
                        <p className="text-xs text-text-secondary">No replies taken in yet. New ones arrive within a few minutes.</p>
                    )}
                </section>
            </div>
        ) : <div className="flex-1 hidden lg:flex items-center justify-center text-text-secondary">Select a post</div>;

    if (error && !posts) return <ErrorMessage className="p-4 text-sm text-amber-400">{error}</ErrorMessage>;
    if (!posts) return <p className="p-4 text-sm text-text-secondary">Loading…</p>;
    if (!posts.length) return <p className="p-4 text-sm text-text-secondary">No posts yet. Posts from the connected accounts show here after the next sync.</p>;
    return (
        <div className="flex-1 flex min-h-0 min-w-0"><div className={`${styles.messageList} ${open ? styles.selectedList : ''} flex flex-col min-h-0`}>
            <div className="px-4 py-3 border-b border-border">
                <h2 className="text-base font-semibold leading-tight">Our posts</h2>
                <p className="text-xs text-text-secondary mt-0.5">What the connected accounts published, with their numbers and new comments.</p>
            </div>
        <ul className={`${styles.postList} flex-1 overflow-y-auto`}>
            {posts.map((p) => (
                <li key={p.id}>
                    {/* A div, not a button: the post's own links and images sit inside it. */}
                    <div className={`${styles.post} w-full text-left px-5 py-4 space-y-3`}>
                        <span className="flex items-center gap-2 text-xs text-text-secondary">
                            <span>@{p.account} · {shortDate(p.publishedAt)}</span>
                            {p.unread ? <span className="rounded-full bg-primary text-[var(--nucleas-ink)] px-2 h-5 leading-5 text-[11px] font-semibold">{p.unread} new</span> : null}
                            {p.open ? <span className="rounded-full border border-border px-2 h-5 leading-5 text-[11px]">{p.open} open</span> : null}
                        </span>
                        <PostBody text={p.text} embed={p.embed} compact />
                        <PostStats stats={p.stats} />
                        <button type="button" className={styles.action} onClick={() => void openPost(p)}>View post & replies</button>
                    </div>
                </li>
            ))}
        </ul>
        </div><ColumnDivider userId={userId}/>{detail}</div>
    );
}
