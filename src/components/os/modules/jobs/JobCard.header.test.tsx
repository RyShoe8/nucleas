import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
vi.mock('@/hooks/os/useWindowManager', () => ({ useWindowManager: () => ({ open: () => {} }) }));
import JobCard, { jobFacts, type JobView } from './JobCard';

function render(headerShownAbove: boolean, overrides: Partial<JobView> = {}) {
  const job = {
    id: 'a'.repeat(24), companyId: 'b'.repeat(24), companyName: 'Tailnote', status: 'active', request: 'Spotlight', level: 'medium', completion: 'review',
    monthlyBudgetMicros: 0, spentThisMonthMicros: 0, nextRunAt: null, error: null, runs: [], canManage: true, opportunities: [], publishing: null,
    design: { skill: 'signature_outreach', title: 'Tailnote signature spotlight', category: 'marketing', instructions: '', fields: [], sourcePolicy: '', delivery: { method: 'nucleas', detail: '', setupSteps: [] }, schedule: { kind: 'weekly', weekdays: [1], time: '09:00', timezone: 'America/Chicago' }, recordsPerRun: 1, recommendedCompletion: 'review', safeguards: [], findings: [], questions: [] },
    ...overrides,
  } as unknown as JobView;
  return renderToStaticMarkup(createElement(JobCard, { job, headerShownAbove }));
}

const count = (html: string, text: string) => html.split(text).length - 1;

describe('the job card header', () => {
  it('opens the proposed approach with a focusable review target and saved plan', () => {
    const html = render(false, { status: 'proposed' });
    expect(html).toMatch(/<button[^>]*aria-controls="[^"]+-result"[^>]*>Review the approach<\/button>/);
    expect(html).toContain('The plan');
  });

  it('keeps the brief out of the heading and displays the agreed goal while planning', () => {
    const request = 'Prepare the game launch campaign. Carry out this agreed plan: ' + 'Full instructions. '.repeat(100);
    const html = render(false, { status: 'proposed', request, design: null, workAgreement: { outcome: request, standard: 'Prepare three platform-specific drafts.', mode: 'repeating', schedule: { kind: 'goal', goal: { quantity: 10, period: 'week' }, workWindow: { weekdays: [1], start: '10:00', end: '19:00' }, timezone: 'America/Chicago' } } } as Partial<JobView>);
    expect(html.match(/<h2[^>]*>(.*?)<\/h2>/)?.[1]).toBe('Prepare the game launch campaign.');
    expect(html).toContain('Goal: 10 per week');
    expect(html).toContain('Prepare three platform-specific drafts.');
  });

  it('offers recovery for an unreadable proposal before its first run', () => {
    const html = render(false, { status: 'proposed', design: null });
    expect(html).toContain('Retry planning');
    expect(html).toContain('The saved approach could not be loaded');
  });

  it('shows the name when nothing above it does', () => {
    expect(count(render(false), 'Tailnote signature spotlight')).toBeGreaterThan(0);
    expect(render(false)).toContain('aria-label="Work options"');
  });

  it('uses the same detail navigation from a legacy job entry point', () => {
    const html = render(true);
    expect(html).not.toContain('font-medium leading-snug');
    expect(html).toContain('aria-label="Work options"');
    expect(html).toContain('Schedule');
    expect(html).not.toContain('Company</dt>');
  });

  it('still says when a dry run failed, which the row above does not', () => {
    const failed = render(true, { status: 'proposed', runs: [{ id: 'r', status: 'failed', dryRun: true, createdAt: '2026-11-05T00:00:00Z' }] } as never);
    expect(failed).toContain('Latest run failed');
  });

  it('labels each detail instead of running them together', () => {
    const job = { companyName: 'Tailnote', completion: 'review', lastRunAt: null, monthlyBudgetMicros: 10_100_000, spentThisMonthMicros: 1_470_000, design: { skill: 'signature_outreach', schedule: { kind: 'weekly', weekdays: [1, 3, 5], time: '09:00', timezone: 'America/Chicago' } } } as unknown as JobView;
    const facts = jobFacts(job, { showCompany: true });
    expect(facts.map((fact) => fact.label)).toEqual(['Company', 'Schedule', 'Last checked', 'Results', 'Spent this month']);
    expect(facts.find((fact) => fact.label === 'Last checked')?.value).toBe('Not yet');
    expect(facts.find((fact) => fact.label === 'Results')?.value).toBe('You review');
    // What was spent, with no per-responsibility budget beside it.
    expect(facts.find((fact) => fact.label === 'Spent this month')).toMatchObject({ value: '$1.47' });
    expect(facts.find((fact) => fact.label === 'Spent this month')?.used).toBeUndefined();
    expect(jobFacts(job, { showCompany: false }).map((fact) => fact.label)).not.toContain('Company');
  });

  it('does not show spending where it would only be noise', () => {
    const base = { companyName: 'T', monthlyBudgetMicros: 1_000_000, spentThisMonthMicros: 3_000_000, design: { schedule: { kind: 'once' } } };
    expect(jobFacts({ ...base, design: { ...base.design, skill: 'social_publish' } } as unknown as JobView, { showCompany: false }).map((fact) => fact.label)).not.toContain('Spent this month');
    expect(jobFacts(base as unknown as JobView, { showCompany: false }).find((fact) => fact.label === 'Spent this month')?.value).toBe('$3.00');
  });

  it('does not put secondary settings controls in front of the result', () => {
    const html = render(true);
    expect(html).not.toContain('Job name');
    expect(html).not.toContain('Monthly AI budget in dollars');
    expect(html).toContain('aria-haspopup="menu"');
    expect(html).not.toContain('Evidence &amp; history');
  });
});
