import { describe, expect, it } from 'vitest';
import { cleanTeammateName, initialTeammateName } from './teammateNames';

describe('teammate names', () => {
  it('keeps the name the role carries most often', () => {
    expect(initialTeammateName('content', 'org', ['Maya Hart', 'Leo Reed', 'Maya Hart', null], new Set())).toBe('Maya Hart');
  });
  it('never reuses a name another teammate has', () => {
    expect(initialTeammateName('content', 'org', ['Maya Hart', 'Leo Reed'], new Set(['Maya Hart']))).toBe('Leo Reed');
    const suggested = initialTeammateName('support', 'org', [], new Set());
    expect(initialTeammateName('support', 'org', [], new Set([suggested]))).not.toBe(suggested);
  });
  it('accepts plain human names only', () => {
    expect(cleanTeammateName('  Nora   Wells ')).toBe('Nora Wells');
    expect(cleanTeammateName("Zoë O'Neil-Park")).toBe("Zoë O'Neil-Park");
    expect(cleanTeammateName('<b>x</b>')).toBeNull();
    expect(cleanTeammateName('A')).toBeNull();
  });
});
