import { describe, expect, it } from 'vitest';
import type { AttentionItem } from '@/lib/attention/types';
import { newItems, notificationFor, notificationId, responseForAction } from './notifications';

const base: AttentionItem = { id: 'job:1', companyId: 'c', companyName: 'Frugal Gambler', employeeName: 'Maya', title: 'Approve the post', detail: '', since: '', moduleId: 'work', payload: { jobId: '1' }, href: '' };
const question: AttentionItem = { ...base, id: 'q:1', answer: { kind: 'questions', questions: [{ id: 'q1', question: 'Which tone?', options: [{ id: 'a', label: 'Playful' }, { id: 'b', label: 'Formal' }] }] } };

describe('phone notifications', () => {
  it('gives each request one stable positive id', () => {
    expect(notificationId('job:1')).toBe(notificationId('job:1'));
    expect(notificationId('job:1')).not.toBe(notificationId('job:2'));
    expect(notificationId('x')).toBeGreaterThan(0);
  });
  it('offers the answer the request takes', () => {
    expect(notificationFor({ ...base, answer: { kind: 'decide', approveLabel: 'Approve', denyLabel: 'Deny' } }).actionTypeId).toBe('nucleas-decide');
    expect(notificationFor({ ...base, answer: { kind: 'retry' } }).actionTypeId).toBe('nucleas-retry');
    expect(notificationFor(question)).toMatchObject({ actionTypeId: 'nucleas-reply', body: 'Which tone?' });
    expect(notificationFor(base).actionTypeId).toBeUndefined();
  });
  it('turns actions into answers', () => {
    expect(responseForAction({ ...base, answer: { kind: 'decide', approveLabel: 'A', denyLabel: 'D' } }, 'deny')).toEqual({ kind: 'decide', decision: 'deny' });
    expect(responseForAction(question, 'reply', 'formal')).toEqual({ kind: 'questions', answers: { q1: { option: 'b' } } });
    expect(responseForAction(question, 'reply', 'Something warmer')).toEqual({ kind: 'questions', answers: { q1: { text: 'Something warmer' } } });
    expect(responseForAction(question, 'tap')).toBeNull();
    expect(responseForAction(base, 'approve')).toBeNull();
  });
  it('notifies once per request', () => { expect(newItems([base, question], ['job:1']).map(i => i.id)).toEqual(['q:1']); });
});
