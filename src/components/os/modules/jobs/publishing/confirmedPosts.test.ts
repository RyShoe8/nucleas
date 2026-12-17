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
    const original = snapshot();
    const [first, second] = original.publishing!.ready;
    const confirmed = new Map([[first.id, { ...first, status: 'posted' as const }]]);
    for (const job of [original, snapshot()]) {
        expect(withoutConfirmedPosts(job, confirmed).publishing?.ready.map(d => d.id)).toEqual(['second']);
    }
    expect(original.publishing?.ready).toHaveLength(2);
    confirmed.set(second.id, { ...second, status: 'posted' });
    expect(withoutConfirmedPosts(original, confirmed).publishing?.ready).toEqual([]);
});

it('keeps a failed save actionable and lets posted history override a stale waiting copy', () => {
    const job = snapshot();
    expect(withoutConfirmedPosts(job, new Map())).toBe(job);
    const view = job.publishing!;
    view.recent.push({ ...view.ready[0], status: 'posted' });
    const result = withoutConfirmedPosts(job, new Map()).publishing!;
    expect(result.ready).toEqual([view.ready[1]]);
    expect(result.recent).toEqual(view.recent);
});

it('updates the launch tally before refresh and after reopening a legacy run', async () => {
    const { workState } = await import('@/lib/work/presentation');
    const record = { platform: 'Reddit', status: 'Ready to post', target_url: 'https://playbound.club/games/reticulating-splines', post_copy: 'City game' };
    const post = { id: 'a', platform: 'reddit', status: 'ready', link: record.target_url, body: record.post_copy, createdAt: '2026-12-16T21:02:32.685Z' };
    const job = {
        status: 'active', design: { skill: 'social_publish' },
        runs: [{ status: 'completed', startedAt: '2026-12-16T21:00:40.061Z', finishedAt: '2026-12-16T21:02:33.000Z',
            output: { records: [{ values: { status: 'Posted' } }, { values: { status: 'Posted' } }, { values: record }] } }],
        publishing: { ready: [post], recent: [], source: { type: 'site', publishedGames: true } },
    } as unknown as JobView;
    const receipt = { ...job.publishing!.ready[0], status: 'posted' as const };
    const next = withoutConfirmedPosts(job, new Map([[receipt.id, receipt]]));
    expect(workState(next).label).toBe('3 posted');
    expect(workState(withoutConfirmedPosts(next, new Map())).label).toBe('3 posted');
    receipt.body = 'Updated by the review team';
    expect(workState(next).label).toBe('3 posted');
    receipt.createdAt = '2026-12-15T21:02:32.685Z';
    expect(workState(next).label).toBe('2 posted · 1 draft prepared');
    Object.assign(record, { delivery_id: 'a' });
    expect(workState(next).label).toBe('3 posted');
});
