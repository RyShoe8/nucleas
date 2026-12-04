import { describe, expect, it } from 'vitest';
import { planningRequestExcerpt, repairEvidence, readableDiagnosticEvidence, unverifiedRepairSummary } from './repairBrief';

describe('repair evidence handoff', () => {
  it('retains failed provider attempts ahead of successful calls within a valid bounded envelope', () => {
    const evidence = repairEvidence({ work: { id: 'a'.repeat(24), request: 'x'.repeat(2000), safeguards: Array(10).fill('rule '.repeat(100)) }, run: {
      id: 'b'.repeat(24), models: [...Array(5).fill({ model: 'free', outcome: 'read '.repeat(100) }),
        { model: 'paid', error: 'tools.5.function.description (too_big)', assignment: 'Fix the record' }],
    } });
    expect(evidence.length).toBeLessThanOrEqual(4400);
    const parsed = JSON.parse(evidence);
    expect(parsed.run.models[0].error).toBe('tools.5.function.description (too_big)');
    expect(parsed.work.id).toBe('a'.repeat(24));
  });
  it('renders literal source passages without JSON escaping the quoted error', () => {
    const error = 'The response said "Missing feed".\nNo result saved.';
    expect(readableDiagnosticEvidence({ run: { error } })).toContain(error);
    expect(readableDiagnosticEvidence({ run: { error } })).toContain('saved.run.error:');
  });
  it('keeps failure evidence at the end of a repair request for worker and reviewer', () => {
    const request = 'Investigate and prepare a repair plan for failed Nucleas work ' + 'a'.repeat(24) + '\n' + 'instructions '.repeat(210) + 'FAILED: three prior runs exhausted paid retries';
    expect(planningRequestExcerpt(request, 1500)).toContain('three prior runs');
    expect(planningRequestExcerpt(request, 2000)).toBe(request);
    expect(planningRequestExcerpt('Ordinary request '.repeat(400), 1500)).toHaveLength(1500);
  });
  it('preserves safeguards and the exact reported retry scope in valid JSON', () => {
    const evidence = JSON.parse(repairEvidence({work:{safeguards:['Recommendations only: never submit']},run:{error:'The last 3 runs already paid for retries and still failed.'}}));
    expect(evidence.work.safeguards).toEqual(['Recommendations only: never submit']);
    expect(evidence.run.error).toContain('last 3 runs');
  });
  it('provides a bounded read-only fallback instead of the rejected draft', () => {
    const result = unverifiedRepairSummary({run:{error:'No verified opportunity; retries skipped across three runs.'}});
    expect(result).toContain('## Repair plan');
    expect(result).toContain('retries skipped across three runs');
    expect(result).toContain('Nothing.');
    expect(result).not.toContain('dummy');
    expect(result).not.toContain('metrics were unavailable');
  });
});
