'use client';

import type { Post } from './types';

const LABELS: [keyof Post['stats'], string, string][] = [
    ['likes', 'like', 'likes'],
    ['replies', 'reply', 'replies'],
    ['reposts', 'repost', 'reposts'],
    ['quotes', 'quote', 'quotes'],
];

export default function PostStats({ stats }: { stats: Post['stats'] }) {
    return (
        <p className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-text-secondary" aria-label="Post stats">
            {LABELS.map(([key, one, many]) => (
                <span key={key}>
                    <span className="font-semibold text-text-primary">{stats[key].toLocaleString()}</span> {stats[key] === 1 ? one : many}
                </span>
            ))}
        </p>
    );
}
