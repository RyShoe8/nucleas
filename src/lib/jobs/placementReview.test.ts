import { describe, expect, it } from 'vitest';
import { readPlacementVerdict, linkTargetProblem } from './placementReview';
import { checkRecords, type JobField } from './schema';
import { evidenceOnlyLinkFailure } from './linkRetry';

describe('placement review boundaries', () => {
  it('requires an explicit verdict and supporting reason', () => {
    expect(readPlacementVerdict('{"verdict":"pass","reason":"Relevant placement","passage":2}')?.passage).toBe(2);
    expect(readPlacementVerdict('{"verdict":"pass"}')).toBeNull();
    expect(readPlacementVerdict('{"verdict":"pass","reason":{}}')).toBeNull();
    expect(readPlacementVerdict('Research still in progress')).toBeNull();
    expect(readPlacementVerdict('<think>{"example":true}</think>```json\n{"verdict":"unverified","reason":"No submission terms found"}\n```'))
      .toEqual({ verdict: 'unverified', reason: 'No submission terms found' });
  });
  it('rejects guessed TLDs and lookalike domains without silently rewriting them', () => {
    for (const url of ['https://frugalgambler.com', 'https://frugalgambler.club.evil.test', 'https://evilfrugalgambler.club']) {
      const problem = linkTargetProblem(url, 'frugalgambler.club');
      expect(problem).toContain('configured company website');
      expect(evidenceOnlyLinkFailure([{ problem: problem! }])).toBe(true);
    }
    expect(linkTargetProblem('https://www.frugalgambler.club/reviews', 'frugalgambler.club')).toBeNull();
    expect(linkTargetProblem('https://playbound.club/games', 'playbound.club')).toBeNull();
  });
  it('allows unknown optional lists but still requires required list content', () => {
    const field: JobField = { key: 'assets', label: 'Assets', type: 'list', required: false, description: '' };
    const output = { records: [{ values: { assets: [] }, sources: ['https://example.com'] }], summary: '', gaps: [] };
    expect(checkRecords([field], output)).toEqual([]);
    expect(checkRecords([{ ...field, required: true }], output)).toEqual([{ record: 0, field: 'assets', problem: 'Assets is missing.' }]);
  });
});
