import { describe, expect, it } from 'vitest';
import { freshEyesPrompt, parseFreshEyes, renderFreshEyes, MAX_FRESH_EYES_ISSUES } from './freshEyes';
import { freshEyesRequest } from '@/lib/companies/meetingPlan';

describe('fresh-eyes review', () => {
  it('tells the reviewer it sees only the document', () => {
    expect(freshEyesPrompt('job')).toMatch(/sees only this text/);
    expect(freshEyesPrompt('plan')).toMatch(/not the meeting/);
  });
  it('parses issues and caps them', () => {
    const many = Array.from({ length: 9 }, (_, i) => ({ problem: `gap ${i}`, fix: 'fix' }));
    expect(parseFreshEyes(JSON.stringify({ issues: many }))).toHaveLength(MAX_FRESH_EYES_ISSUES);
    expect(parseFreshEyes('```json\n{"issues": []}\n```')).toEqual([]);
    expect(parseFreshEyes('looks fine to me')).toBeNull();
  });
  it('renders issues for the author and the meeting', () => {
    const issues = [{ problem: 'No owner for step 2', fix: 'Name Dana' }];
    expect(renderFreshEyes(issues)).toContain('Suggested fix: Name Dana');
    const request = freshEyesRequest('## Goal\nShip it', issues);
    expect(request).toContain('No owner for step 2');
    expect(request).toContain('## Plan');
  });
});
