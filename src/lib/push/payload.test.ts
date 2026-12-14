import { describe, expect, it } from 'vitest';
import type { AttentionItem } from '@/lib/attention/types';
import { newForDevice, openPath, pushPayloadFor, rememberSent } from './payload';

const base: AttentionItem = { id: 'a', companyId: 'c', companyName: 'Frugal Gambler', employeeName: 'Maya', title: 'Approve the post', detail: '', since: '', moduleId: 'work', payload: {}, href: 'https://nucleas.app/os/desktop?module=work&payload=%7B%7D' };

describe('push payloads', () => {
  it('opens the same screen on any host', () => { expect(openPath(base.href)).toBe('/os/desktop?module=work&payload=%7B%7D'); });
  it('denies in place but sends approve to the app for its second confirmation', () => {
    const p = pushPayloadFor({ ...base, answer: { kind: 'decide', approveLabel: 'Publish', denyLabel: 'Hold' } });
    expect(p.actions).toEqual([{ action: 'open', title: 'Publish…' }, { action: 'deny', title: 'Hold' }]);
    expect(p.data.responses).toEqual({ deny: { kind: 'decide', decision: 'deny' } });
  });
  it('offers up to two answers as buttons, otherwise opens', () => {
    const two = pushPayloadFor({ ...base, answer: { kind: 'questions', questions: [{ id: 'q', question: 'Tone?', options: [{ id: 'x', label: 'Playful' }, { id: 'y', label: 'Formal' }] }] } });
    expect(two.body).toBe('Tone?');
    expect(two.data.responses['option-y']).toEqual({ kind: 'questions', answers: { q: { option: 'y' } } });
    const three = pushPayloadFor({ ...base, answer: { kind: 'questions', questions: [{ id: 'q', question: 'Tone?', options: [{ id: 'x', label: 'A' }, { id: 'y', label: 'B' }, { id: 'z', label: 'C' }] }] } });
    expect(three.actions).toEqual([{ action: 'open', title: 'Answer' }]);
  });
  it('sends each request once, a few at a time', () => {
    const items = ['a', 'b', 'c'].map(id => ({ ...base, id }));
    expect(newForDevice(items, ['a'], 1).map(i => i.id)).toEqual(['b']);
    expect(rememberSent(['b'], ['a', 'b'])).toEqual(['b', 'a']);
  });
});
