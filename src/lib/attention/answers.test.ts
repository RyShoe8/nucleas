import { describe, expect, it } from 'vitest';
import { answerFor, cleanQuestions } from './answers';
import { attentionResponseError, type AttentionItem } from './types';
const item = (id: string, payload: Record<string, string> = {}): AttentionItem => ({ id, companyId: 'c', companyName: 'Co', employeeName: 'Mara', title: 't', detail: 'd', since: '', moduleId: 'work', payload, href: '' });
const questions = [{ id: 'inbox', question: 'Which contact email should listings use?', options: [{ id: 'hello', label: 'hello@' }, { id: 'partners', label: 'partners@' }], recommended: 'hello' }];
const context = { questionsByJob: new Map([['j1', questions]]), failedRunIds: new Set(['run:r9']) };
describe('answerFor', () => {
  it('offers the open questions of a job that needs answers', () => {
    expect(answerFor(item('job:j1:needs_answers', { jobId: 'j1' }), context)).toEqual({ kind: 'questions', questions });
  });
  it('offers nothing when the job has no questions to show', () => {
    expect(answerFor(item('job:j2:needs_answers', { jobId: 'j2' }), context)).toBeUndefined();
  });
  it('offers approve or deny for a pending external action', () => {
    expect(answerFor(item('approval:a1', { approvalId: 'a1' }), context)?.kind).toBe('decide');
  });
  it('offers one retry only for a failed latest run', () => {
    expect(answerFor(item('run:r9', { jobId: 'j1' }), context)).toEqual({ kind: 'retry' });
    expect(answerFor(item('run:r1', { jobId: 'j1', runId: 'r1' }), context)).toBeUndefined();
  });
  it('leaves result reviews, publishing and budgets to their screens', () => {
    for (const id of ['delivery:d1', 'plan:p1', 'voice:v1', 'job:j1:proposed']) expect(answerFor(item(id, { jobId: 'j1' }), context)).toBeUndefined();
  });
});
describe('cleanQuestions', () => {
  it('keeps well-formed questions and drops unknown recommendations', () => {
    expect(cleanQuestions([{ id: 'a', question: 'Which?', options: [{ id: 'x', label: 'X' }, { bad: 1 }], recommended: 'zzz' }, 'junk'])).toEqual([{ id: 'a', question: 'Which?', options: [{ id: 'x', label: 'X' }] }]);
    expect(cleanQuestions(undefined)).toEqual([]);
  });
});
describe('attentionResponseError', () => {
  const answer = { kind: 'questions' as const, questions };
  it('accepts an offered option or a typed answer', () => {
    expect(attentionResponseError(answer, { kind: 'questions', answers: { inbox: { option: 'partners' } } })).toBeNull();
    expect(attentionResponseError(answer, { kind: 'questions', answers: { inbox: { text: 'Use support@' } } })).toBeNull();
  });
  it('rejects options that were not offered, unknown questions and empty answers', () => {
    expect(attentionResponseError(answer, { kind: 'questions', answers: { inbox: { option: 'other' } } })).toMatch(/offered/);
    expect(attentionResponseError(answer, { kind: 'questions', answers: { nope: { option: 'hello' } } })).toMatch(/no longer open/);
    expect(attentionResponseError(answer, { kind: 'questions', answers: {} })).toMatch(/at least one/);
  });
  it('rejects a response of another kind or for a request with no inline answer', () => {
    expect(attentionResponseError(answer, { kind: 'retry' })).toMatch(/does not fit/);
    expect(attentionResponseError(undefined, { kind: 'retry' })).toMatch(/Open this request/);
    expect(attentionResponseError({ kind: 'decide', approveLabel: 'A', denyLabel: 'D' }, { kind: 'decide', decision: 'maybe' })).toMatch(/approve or deny/);
  });
});
