import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
vi.mock('@/hooks/os/useWindowManager', () => ({ useWindowManager: () => ({ open: () => {} }) }));
import { jobFacts, type JobView } from './JobPrimitives';
import WorkPanel from './WorkPanel';

function render(embedded: boolean, overrides: Partial<JobView> = {}) {
  const job = {
    id: 'a'.repeat(24), companyId: 'b'.repeat(24), companyName: 'Tailnote', status: 'active', request: 'Spotlight', level: 'medium', completion: 'review',
    monthlyBudgetMicros: 0, spentThisMonthMicros: 0, nextRunAt: null, error: null, runs: [], canManage: true, opportunities: [], publishing: null,
    design: { skill: 'signature_outreach', title: 'Tailnote signature spotlight', category: 'marketing', instructions: '', fields: [], sourcePolicy: '', delivery: { method: 'nucleas', detail: '', setupSteps: [] }, schedule: { kind: 'weekly', weekdays: [1], time: '09:00', timezone: 'America/Chicago' }, recordsPerRun: 1, recommendedCompletion: 'review', safeguards: [], findings: [], questions: [] },
    ...overrides,
  } as unknown as JobView;
  return renderToStaticMarkup(createElement(WorkPanel, { job, embedded, onChange: () => {} }));
}

const count = (html: string, text: string) => html.split(text).length - 1;

describe('the job window header', () => {
  it('shows the proposed approach itself, without a button to reach it', () => {
    const html = render(false, { status: 'proposed' });
    expect(html).toContain('Needs you');
    expect(html).not.toContain('Review the approach');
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
  });

  it('leaves the name to the window when it is embedded, and keeps one Details section', () => {
    const html = render(true);
    expect(html).not.toContain('font-medium leading-snug');
    expect(html).not.toContain('<h2');
    expect(html.split('>Details</strong>').length).toBe(2);
    expect(html).not.toContain('Company</dt>');
  });

  it('still says when a dry run failed, which the row above does not', () => {
    const failed = render(true, { status: 'proposed', runs: [{ id: 'r', status: 'failed', dryRun: true, createdAt: '2026-11-05T00:00:00Z' }] } as never);
    expect(failed).toContain('The trial run failed: retry it or reject the plan.');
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
    expect(html).toMatch(/aria-expanded="false"[^>]*>.*Details/);
  });
});
