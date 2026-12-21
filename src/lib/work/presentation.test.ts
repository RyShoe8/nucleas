import { expect, it } from 'vitest';
import { goalLabel, workState, resultDecision, jobState, stateLine } from './presentation';
import type { JobView } from '@/components/os/modules/jobs/JobPrimitives';
const job = (overrides: Record<string, unknown> = {}) => ({ status: 'active', runs: [], error: null, publishing: null, ...overrides }) as unknown as JobView;
it('keeps deleted work quiet even with unfinished or failed historical results', () => {
    for (const status of ['running', 'failed', 'needs_review']) {
        expect(workState(job({ status: 'archived', error: 'Old failure', runs: [{ status }] }))).toEqual({ label: 'Archived', tone: 'quiet' });
    }
});
it('uses the opportunity decision rather than a second review and honors saved manual handoffs', () => {
    const example = job({ runs: [{ id: 'run', status: 'needs_review' }], opportunities: [{ runId: 'run', status: 'approved', submission: { state: 'manual' } }] });
    expect(workState(example).label).toBe('Needs your decision');
    example.opportunities[0].status = 'saved';
    expect(workState(example).tone).toBe('quiet');
    example.opportunities[0].status = 'submitted';
    expect(workState(example).tone).toBe('quiet');
});
it('does not confuse an enabled schedule with execution or a failed result', () => {
    expect(workState(job()).label).toBe('Ready for next run');
    expect(workState(job({ runs: [{ status: 'failed' }] })).label).toBe('Latest run failed');
    // A failure Nucleas will retry on its own is not something the person has to act on, until it keeps happening.
    const nextRunAt = '2026-12-22T15:00:00Z';
    expect(workState(job({ nextRunAt, runs: [{ status: 'failed' }, { status: 'completed' }] }))).toMatchObject({ tone: 'quiet', label: 'Last run did not finish · trying again' });
    expect(workState(job({ nextRunAt, runs: [{ status: 'failed' }, { status: 'failed' }, { status: 'failed' }] })).tone).toBe('attention');
    expect(workState(job({ runs: [{ status: 'running' }] })).label).toBe('Working');
    expect(workState(job({ runs: [{ status: 'completed' }] })).label).toBe('Run completed');
    expect(workState(job({ runs: [{ status: 'needs_review' }] })).label).toBe('Needs your review');
});
it('separates a fruitless check from credited links and excludes pending work', () => {
    const example = job({
        design: { skill: 'link_building', schedule: { kind: 'goal', goal: { period: 'week' } } },
        runs: [{ id: 'current', status: 'completed', output: { records: [] } }],
        opportunities: [{ runId: 'old', status: 'submitted' }],
        goalProgress: { completed: 1, target: 3, pending: 2, waiting: 1 },
    });
    expect(workState(example)).toEqual({ label: 'No new link opportunities · 1/3 links this week', tone: 'quiet' });
    expect(workState(example, { includeGoal: false }).label).toBe('No new link opportunities');
    expect(goalLabel(example)).toBe('1/3 links this week');
    example.runs[0].status = 'failed';
    expect(workState(example).label).toBe('Latest run failed · 1/3 links this week');
    example.runs[0].status = 'running';
    expect(workState(example).label).toBe('Working · 1/3 links this week');
});
it('keeps opportunities distinct from submissions and retains the decision', () => {
    const example = job({
        design: { skill: 'link_building', schedule: { kind: 'goal', goal: { period: 'month' } } },
        runs: [{ id: 'run', status: 'completed', output: { records: [{}] } }],
        opportunities: [{ runId: 'run', status: 'recommended' }],
        goalProgress: { completed: 0, target: 20 },
    });
    expect(workState(example).label).toBe('Needs your decision · 1 opportunity found · 0/20 links this month');
    example.opportunities[0].status = 'submitted';
    example.goalProgress!.completed = 1;
    expect(workState(example).label).toBe('1 submitted · 1/20 links this month');
});
it('identifies empty campaigns and spotlights, and distinguishes drafts from posts', () => {
    const runs = [{ status: 'completed', output: { records: [] } }];
    expect(workState(job({ design: { skill: 'signature_outreach' }, runs })).label).toBe('No qualified prospect found');
    const campaign = job({ design: { skill: 'social_publish' }, publishing: { source: { type: 'site', publishedGames: true } }, runs });
    expect(workState(campaign).label).toBe('No new game campaigns');
    campaign.runs[0].output!.records = ['Posted', 'Posted', 'Ready to post'].map(status => ({ values: { status }, sources: [] }));
    expect(workState(campaign).label).toBe('2 posted · 1 draft prepared');
});
it('names the actual effect of decisions rather than a generic accept button', () => {
    expect(resultDecision(job({ design: { skill: 'brand_voice' } }), true).label).toBe('Save Voice draft');
    expect(resultDecision(job({ design: { skill: 'marketing_plan' } }), true).label).toBe('Save marketing plan draft');
    expect(resultDecision(job({ design: { schedule: { kind: 'weekly' } } }), true).label).toContain('enable schedule');
    expect(resultDecision(job({ design: { schedule: { kind: 'once' } } }), true).label).toBe('Approve result');
});

it('puts every job in one of five states with one plain sentence', () => {
    const weekly = { skill: 'link_building', schedule: { kind: 'weekly' } };
    const name = (over: Record<string, unknown>, asks: string[] = []) => jobState(job({ design: weekly, ...over }), { asks, owner: 'Maya' });
    expect(name({ runs: [{ status: 'running' }] })).toMatchObject({ name: 'Working', sentence: 'Maya is working on it. You can leave this screen.' });
    expect(name({}, ['Approve the plan', 'Review a result', 'Post it'])).toMatchObject({ name: 'Needs you', sentence: 'Approve the plan. 2 more things wait after that.' });
    expect(name({ runs: [{ status: 'completed', output: { records: [] } }] })).toMatchObject({ name: 'On schedule', sentence: 'Nothing for you to do.' });
    expect(name({ status: 'paused' }, ['Old ask']).name).toBe('Paused');
    expect(name({ status: 'done' }).name).toBe('Done');
    expect(name({ design: { schedule: { kind: 'once' } }, runs: [{ status: 'completed' }] }).name).toBe('Done');
});
it('names a stopped post check and a budget wait instead of hiding them', () => {
    expect(jobState(job({ publishing: { ready: [{ status: 'uncertain' }], source: {} } }))).toMatchObject({ name: 'Needs you', sentence: 'Nucleas could not confirm that the last post went out. Check it below.' });
    expect(jobState(job({ waitingForPlanBudget: true })).sentence).toContain('monthly AI budget');
    expect(stateLine(job({ waitingForPlanBudget: true }))).toBe('Paused · Waiting for budget');
});
