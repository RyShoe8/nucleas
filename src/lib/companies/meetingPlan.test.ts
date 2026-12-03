import { describe, expect, it } from 'vitest';
import { extractPlan } from './meetingPlan';

describe('extractPlan', () => {
  it('takes the plan section up to the next heading of the same level', () => {
    const text = 'Intro\n\n## Plan\n1. Write ten articles\n2. Share them weekly\n### Risks\nCost\n\n## Open questions\n- Budget?';
    expect(extractPlan(text)).toBe('1. Write ten articles\n2. Share them weekly\n### Risks\nCost');
  });
  it('accepts revised plan headings and runs to the end', () => {
    expect(extractPlan('Agreed.\n\n## Revised Plan\n- Step one is to launch the newsletter')).toBe('- Step one is to launch the newsletter');
  });
  it('returns null when there is no plan heading', () => {
    expect(extractPlan('**Recommendation:** do the thing')).toBeNull();
    expect(extractPlan('## Planning notes\nSomething long enough to count here')).toBeNull();
  });
});
