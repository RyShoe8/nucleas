'use client';

import type { Post } from './types';

export default function PostStats({ stats }: { stats: Post['stats'] }) {
    const items: [string, number][] = [['likes', stats.likes], ['replies', stats.replies], ['reposts', stats.reposts], ['quotes', stats.quotes]];
    return (
        <p className="flex flex-wrap gap-3 text-[11px] text-text-secondary" aria-label="Post stats">
            {items.map(([label, n]) => (
                <span key={label}><span className="font-semibold text-text-primary">{n.toLocaleString()}</span> {n === 1 ? label.replace(/s$/, '') : label}</span>
            ))}
        </p>
    );
}
