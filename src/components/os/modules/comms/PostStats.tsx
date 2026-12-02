'use client';

import styles from './Comms.module.css';

import type { Post } from './types';

const LABELS: [keyof Post['stats'], string, string][] = [
    ['likes', 'like', 'likes'],
    ['replies', 'reply', 'replies'],
    ['reposts', 'repost', 'reposts'],
    ['quotes', 'quote', 'quotes'],
];

export default function PostStats({ stats }: { stats: Post['stats'] }) {
    return (
        <dl className={styles.stats} aria-label="Post stats">
            {LABELS.map(([key, one, many]) => (
                <div key={key} className={styles.stat}>
                    <dt className={styles.statLabel}>{stats[key] === 1 ? one : many}</dt>
                    <dd className={styles.statValue}>{stats[key].toLocaleString()}</dd>
                </div>
            ))}
        </dl>
    );
}
