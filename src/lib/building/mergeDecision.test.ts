import { describe, expect, it } from 'vitest';
import { decideMerge, MIN_OPEN_MS, NO_CHECKS_GIVE_UP_MS } from './mergeDecision';

const now = new Date('2026-12-09T12:00:00Z');
const old = new Date(now.getTime() - MIN_OPEN_MS - 1000);
const green = [{ name: 'platform', done: true, ok: true }];
const base = { merged: false, state: 'open', mergeableState: 'clean', openedAt: old, checks: green, now };

describe('decideMerge', () => {
  it('merges a clean pull request whose checks all passed', () => {
    expect(decideMerge(base)).toEqual({ action: 'merge' });
  });
  it('hands back on a failed check, a conflict or a closed pull request', () => {
    expect(decideMerge({ ...base, checks: [...green, { name: 'tests', done: true, ok: false }] })).toMatchObject({ action: 'hand_back', reason: expect.stringContaining('tests') });
    expect(decideMerge({ ...base, mergeableState: 'dirty' }).action).toBe('hand_back');
    expect(decideMerge({ ...base, state: 'closed' }).action).toBe('hand_back');
  });
  it('waits while checks run, register or GitHub is still computing', () => {
    expect(decideMerge({ ...base, openedAt: now }).action).toBe('wait');
    expect(decideMerge({ ...base, checks: [{ name: 'platform', done: false, ok: false }] }).action).toBe('wait');
    expect(decideMerge({ ...base, mergeableState: 'unknown' }).action).toBe('wait');
    expect(decideMerge({ ...base, checks: [] }).action).toBe('wait');
  });
  it('never merges without checks; a person decides after an hour', () => {
    expect(decideMerge({ ...base, checks: [], openedAt: new Date(now.getTime() - NO_CHECKS_GIVE_UP_MS - 1) }).action).toBe('hand_back');
  });
  it('recognises a pull request someone already merged', () => {
    expect(decideMerge({ ...base, merged: true }).action).toBe('already_merged');
  });
});
