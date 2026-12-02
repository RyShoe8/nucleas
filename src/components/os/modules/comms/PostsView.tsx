'use client';

import { useEffect, useState } from 'react';
import PostBody from './PostBody';
import PostStats from './PostStats';
import { api, personName, shortDate, type Post, type QueueItem } from './types';

/** Our published posts with their numbers and unread-comment badges; a post opens in full with its commenters. */
export default function PostsView({ inboxId, tick, onOpenConversation }: { inboxId: string | null; tick: number; onOpenConversation: (item: QueueItem) => void }) {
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

    if (open) {
        return (
            <div className="flex-1 overflow-y-auto p-4 space-y-4">
                <button type="button" onClick={() => setOpen(null)} className="text-xs text-text-secondary hover:underline">← All posts</button>
                <article className="rounded border border-border p-3 space-y-2">
                    <p className="text-[11px] text-text-secondary">@{open.post.account} · {shortDate(open.post.publishedAt)}{open.post.url ? <> · <a href={open.post.url} target="_blank" rel="noopener noreferrer" className="underline">Open on Bluesky</a></> : null}</p>
                    <PostBody text={open.post.text} embed={open.post.embed} url={open.post.url} />
                    <PostStats stats={open.post.stats} />
                </article>
                <section>
                    <h3 className="text-xs font-semibold text-text-secondary mb-2">Comments ({open.conversations.length})</h3>
                    {open.conversations.length ? (
                        <ul className="divide-y divide-border border border-border rounded">
                            {open.conversations.map((c) => (
                                <li key={c.id}>
                                    <button type="button" onClick={() => onOpenConversation(c)} className="w-full text-left px-3 py-2 hover:bg-background-card">
                                        <span className={`text-[13px] ${c.unread ? 'font-semibold' : ''}`}>{personName(c.contact)}</span>
                                        <span className="text-[11px] text-text-secondary"> · {shortDate(c.lastMessageAt)} · {c.status === 'done' ? 'Answered' : 'Open'}{c.replying ? ` · ${c.replying.name} replying` : ''}</span>
                                        <span className="block text-xs text-text-secondary truncate">{c.preview}</span>
                                    </button>
                                </li>
                            ))}
                        </ul>
                    ) : (
                        <p className="text-xs text-text-secondary">No replies taken in yet. New ones arrive within a few minutes.</p>
                    )}
                </section>
            </div>
        );
    }

    if (error && !posts) return <p className="p-4 text-sm text-amber-400">{error}</p>;
    if (!posts) return <p className="p-4 text-sm text-text-secondary">Loading…</p>;
    if (!posts.length) return <p className="p-4 text-sm text-text-secondary">No posts yet. Posts from the connected accounts show here after the next sync.</p>;
    return (
        <ul className="flex-1 overflow-y-auto divide-y divide-border">
            {posts.map((p) => (
                <li key={p.id}>
                    {/* A div, not a button: the post's own links and images sit inside it. */}
                    <div role="button" tabIndex={0} onClick={() => void openPost(p)} onKeyDown={(e) => { if (e.key === 'Enter') void openPost(p); }} className="w-full text-left px-4 py-3 hover:bg-background-card space-y-2 cursor-pointer">
                        <span className="flex items-center gap-2 text-[11px] text-text-secondary">
                            <span>@{p.account} · {shortDate(p.publishedAt)}</span>
                            {p.unread ? <span className="rounded-full bg-primary text-white px-1.5 text-[10px] font-semibold">{p.unread} new</span> : null}
                            {p.open ? <span className="rounded-full border border-border px-1.5 text-[10px]">{p.open} open</span> : null}
                        </span>
                        <PostBody text={p.text} embed={p.embed} compact />
                        <PostStats stats={p.stats} />
                    </div>
                </li>
            ))}
        </ul>
    );
}
