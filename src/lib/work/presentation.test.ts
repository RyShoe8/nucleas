import { expect, it } from 'vitest';
import { workState, resultDecision } from './presentation';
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
    expect(workState(job({ runs: [{ status: 'running' }] })).label).toBe('Working');
    expect(workState(job({ runs: [{ status: 'completed' }] })).label).toBe('Latest result completed');
    expect(workState(job({ runs: [{ status: 'needs_review' }] })).label).toBe('Needs your review');
});
it('names the actual effect of decisions rather than a generic accept button', () => {
    expect(resultDecision(job({ design: { skill: 'brand_voice' } }), true).label).toBe('Save Voice draft');
    expect(resultDecision(job({ design: { skill: 'marketing_plan' } }), true).label).toBe('Save marketing plan draft');
    expect(resultDecision(job({ design: { schedule: { kind: 'weekly' } } }), true).label).toContain('enable schedule');
    expect(resultDecision(job({ design: { schedule: { kind: 'once' } } }), true).label).toBe('Approve result');
});
