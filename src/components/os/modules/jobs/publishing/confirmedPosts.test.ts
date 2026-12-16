import { expect, it } from 'vitest';
import type { JobView } from '../JobPrimitives';
import { withoutConfirmedPosts } from './confirmedPosts';

function snapshot() {
    return { publishing: {
        ready: ['first', 'second'].map(id => ({ id, status: 'ready', itemTitle: 'Same title' })),
        recent: [],
    } } as unknown as JobView;
}

it('advances to the next card on receipt even if the refresh is stale', () => {
    const confirmed = new Set(['first']);
    const original = snapshot();
    for (const job of [original, snapshot()]) {
        expect(withoutConfirmedPosts(job, confirmed).publishing?.ready.map(d => d.id)).toEqual(['second']);
    }
    expect(original.publishing?.ready).toHaveLength(2);
    confirmed.add('second');
    expect(withoutConfirmedPosts(original, confirmed).publishing?.ready).toEqual([]);
});

it('keeps a failed save actionable and lets posted history override a stale waiting copy', () => {
    const job = snapshot();
    expect(withoutConfirmedPosts(job, new Set())).toBe(job);
    const view = job.publishing!;
    view.recent.push({ ...view.ready[0], status: 'posted' });
    const result = withoutConfirmedPosts(job, new Set()).publishing!;
    expect(result.ready).toEqual([view.ready[1]]);
    expect(result.recent).toEqual(view.recent);
});
