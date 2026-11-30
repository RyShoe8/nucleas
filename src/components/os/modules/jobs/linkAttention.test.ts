import { expect, it } from 'vitest';
import { linkNeedsAction } from './linkAttention';
import { queueFor } from './workQueue';
import type { JobView } from './JobPrimitives';

it('keeps recommendations and approved placements awaiting submission in human review', () => {
    expect(['recommended', 'approved'].filter(linkNeedsAction)).toEqual(['recommended', 'approved']);
    for (const status of ['saved', 'submitted', 'live', 'rejected', 'submission_rejected', 'removed', 'expired', 'nonexistent']) expect(linkNeedsAction(status)).toBe(false);
});

it('offers one link action instead of a duplicate run approval, and clears deferred work', () => {
    const job = { id: 'job', status: 'active', updatedAt: '2026-11-30', design: { skill: 'link_building' }, runs: [{ id: 'run', status: 'needs_review', startedAt: '2026-11-30' }], opportunities: [{ id: 'link', runId: 'run', status: 'recommended', updatedAt: '2026-11-30', values: {} }] } as unknown as JobView;
    expect(queueFor(job)).toHaveLength(1);
    expect(queueFor(job)[0].target).toEqual({ kind: 'opportunity', id: 'link' });
    job.opportunities[0].status = 'saved';
    expect(queueFor(job)).toEqual([]);
    job.opportunities = [];
    expect(queueFor(job)[0].target).toEqual({ kind: 'run', id: 'run' });
});
