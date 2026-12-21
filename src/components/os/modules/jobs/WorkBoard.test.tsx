import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
vi.mock('@/hooks/os/useWindowManager', () => ({ useWindowManager: () => ({ open: () => {} }) }));
vi.mock('../TeamEvidence', () => ({ LiveExchange: () => null }));
import type { JobView } from './JobPrimitives';
import SubmittedSites from './SubmittedSites';

it('summarizes submitted sites without counting pending or unavailable checks as active', () => {
  const markup = renderToStaticMarkup(createElement(SubmittedSites, { sites: [
    { id: '1', url: 'https://directory.org/member', state: 'Active', submittedAt: null, checkedAt: null },
    { id: '2', url: 'https://pending.org/', state: 'Pending', submittedAt: null, checkedAt: null },
    { id: '3', url: 'https://unavailable.org/', state: 'Unverified', submittedAt: null, checkedAt: null },
  ] }));
  expect(markup).toContain('Submitted sites · 3');
  expect(markup).toContain('1 active');
  expect(markup).toContain('href="https://directory.org/member"');
  expect(markup).toContain('Pending');
  expect(markup).toContain('Unverified');
});
import WorkBoard, { JobPanel } from './WorkBoard';
import { jobLine, memberOf, modeLine, queueFor } from './workQueue';

const id = (c: string) => c.repeat(24);
const job = (overrides: Record<string, unknown> = {}) => ({
  id: id('a'), companyId: id('b'), companyName: 'PlayBound', status: 'active', request: 'Post new games', canManage: true, runs: [], opportunities: [], publishing: null,
  updatedAt: '2026-11-10T00:00:00Z', createdAt: '2026-11-01T00:00:00Z', lastRunAt: null, nextRunAt: null, completion: 'review', spentThisMonthMicros: 0, teamRole: 'marketing',
  design: { skill: 'link_building', title: 'Link building', category: 'marketing', fields: [], questions: [], schedule: { kind: 'daily', time: '09:00' } },
  ...overrides,
}) as unknown as JobView;
const delivery = (overrides: Record<string, unknown> = {}) => ({ id: id('d'), platform: 'reddit', status: 'ready', itemTitle: 'Factorio', title: 'New Game: Factorio', body: 'Build factories', link: null, assets: [], postedUrl: null, postedAt: null, error: null, createdAt: '2026-11-12T00:00:00Z', fields: null, screenshot: null, ...overrides });
const publishing = (ready: unknown[]) => ({ channels: [{ platform: 'facebook', mode: 'auto' }, { platform: 'bluesky', mode: 'auto' }, { platform: 'reddit', mode: 'manual' }], notifyUserIds: [], examples: {}, source: { type: 'site' }, notes: {}, admin: null, ready, recent: [], postedThisWeek: 0 });

describe('what a job needs from a person', () => {
  it('offers a checked rewrite on the saved Facebook launch card', () => {
    const current = job({ design: { ...job().design, skill: 'social_publish' }, publishing: publishing([
      delivery({ platform: 'facebook', promoProject: { companyId: id('a'), projectId: id('b') }, error: 'Review incomplete' }),
    ]) });
    const html = renderToStaticMarkup(createElement(JobPanel, { job: current, focus: { kind: 'delivery', id: id('d') }, onChange: () => {} }));
    expect(html).toContain('Rewrite &amp; check draft');
  });
  it('lists each waiting post, naming what follows the Reddit post', () => {
    const items = queueFor(job({ publishing: publishing([delivery({ following: [delivery({ id: id('e'), platform: 'facebook' }), delivery({ id: id('f'), platform: 'bluesky' })] })]) }));
    expect(items.map((i) => i.label)).toEqual(['Post “Factorio” to Reddit, then Facebook and Bluesky follow']);
    expect(items[0]?.target).toEqual({ kind: 'delivery', id: id('d') });
  });

  it('counts questions, plans, results to review and link opportunities, oldest first', () => {
    expect(queueFor(job({ status: 'needs_answers', design: { ...job().design, questions: [{}, {}] } }))[0]?.label).toBe('Answer 2 questions so the plan can be finished');
    expect(queueFor(job({ status: 'proposed' }))[0]?.label).toBe('Approve the plan, or reject it');
    const items = queueFor(job({
      runs: [{ id: 'r1', status: 'needs_review', dryRun: false, startedAt: '2026-11-11T00:00:00Z', finishedAt: '2026-11-11T01:00:00Z' }],
      opportunities: [{ id: 'o1', status: 'recommended', values: { opportunity_type: 'Resource page' }, updatedAt: '2026-11-09T00:00:00Z' }, { id: 'o2', status: 'submitted', values: {}, updatedAt: '2026-11-09T00:00:00Z' }],
    }));
    expect(items.map((i) => i.label)).toEqual(['Review a listing: Resource page', 'Review a finished result']);
  });

  it('needs nothing from a quiet job', () => {
    expect(queueFor(job())).toEqual([]);
  });
});

describe('a job row in a few words', () => {
  it('says how results go out', () => {
    expect(modeLine(job({ publishing: publishing([]) }))).toBe('Facebook, Bluesky automatic · Reddit waits for you');
    expect(modeLine(job({ completion: 'automatic' }))).toBe('Results count automatically when every check passes');
  });
  it('says what it is doing', () => {
    expect(jobLine(job({ status: 'paused' }), 'Every day at 09:00')).toBe('Paused · Every day at 09:00');
    expect(jobLine(job({ runs: [{ id: 'r', status: 'running', progressState: { label: 'Reading sites' } }] }), 'x')).toBe('Working now · Reading sites');
  });
  it('belongs to its team member', () => {
    expect(memberOf(job({ teamRole: 'engineering' }))).toBe('engineering');
  });
});

describe('the Work board', () => {
  const render = (jobs: JobView[]) => renderToStaticMarkup(createElement(WorkBoard, { jobs, activity: [], names: new Map([[id('b'), 'PlayBound']]), selected: 'all', createdId: null }));

  it('puts what needs you first, with who it is for, then the company opened to that member', () => {
    const html = render([job({ publishing: publishing([delivery()]), design: { ...job().design, skill: 'social_publish', title: 'New game posts', schedule: { kind: 'hourly' } } }), job({ id: id('c'), design: { ...job().design, title: 'Evergreen posts' } })]);
    expect(html.indexOf('Needs you')).toBeLessThan(html.indexOf('New game posts'));
    expect(html).toContain('Post “Factorio” to Reddit');
    expect(html).toContain('Marketing · PlayBound');
    expect(html).toContain('New game posts');
    expect(html).toContain('1 waiting');
    expect(html).toContain('Evergreen posts');
  });

  it('says so when nothing needs you, and keeps quiet companies folded', () => {
    const html = render([job()]);
    expect(html).toContain('Nothing needs you right now.');
    expect(html).toContain('PlayBound');
    expect(html).not.toContain('Link building');
  });

  it('opens a publishing warning from its run notification and lets a manager resolve it', () => {
    const run = (id: string, summary: string) => ({ id, status: 'needs_review', dryRun: false, startedAt: '2026-11-20T00:00:00Z', issues: [], output: { records: [], gaps: [summary], summary } });
    const current = job({ publishing: publishing([]), design: { ...job().design, skill: 'social_publish' }, runs: [run('newer', 'A newer warning'), run('older', 'Six pages skipped after a site change')] });
    const html = renderToStaticMarkup(createElement(JobPanel, { job: current, focus: { kind: 'run', id: 'older' }, onChange: () => {} }));
    expect(html).toContain('Six pages skipped after a site change');
    expect(html).not.toContain('A newer warning');
    expect(html).toContain('>Details</strong>');
    expect(html).toContain('>Approve result<');
    expect(html).toContain('>Decline<');
  });
  it('keeps a historical link submission visible when opened from a notification', () => {
    const current = job({ opportunities: [{ id: 'old-opportunity', runId: 'older-run', status: 'submitted', opportunityUrl: 'https://directory.example/old', values: { opportunity_type: 'Resource listing' }, sources: [], targetUrl: null, liveLinkUrl: null }] });
    const html = renderToStaticMarkup(createElement(JobPanel, { job: current, focus: { kind: 'opportunity', id: 'old-opportunity' }, onChange: () => {} }));
    expect(html).toContain('data-opportunity-id="old-opportunity"');
    expect(html).toContain('https://directory.example/old');
  });

});

it('shows the running attempt without a company saved-plan editor or duplicate heading', () => {
  const current = job({ design: { ...job().design, skill: 'marketing_plan', title: 'New marketing plan', schedule: { kind: 'once' } }, runs: [
    { id: 'old', status: 'needs_review', startedAt: '2026-12-01T10:00:00Z', issues: [], output: { records: [], gaps: [], summary: 'Older draft content' } },
    { id: 'new', status: 'running', startedAt: '2026-12-02T10:00:00Z', progress: [], progressState: { label: 'Preparing context', stage: 'preparing', percent: 8, updatedAt: '2026-12-02T10:00:00Z' } },
  ] });
  const html = renderToStaticMarkup(createElement(JobPanel, { job: current, embedded: true, onChange: () => {} }));
  expect(html).toContain('Preparing context');
  expect(html).not.toContain('Older draft content');
  expect(html).not.toContain('Loading marketing plan');
  expect(html).not.toContain('<h2');
  expect(html).not.toContain('Delete responsibility');
  expect(html).toContain('is working on it');
  expect(html).toContain('Started');
});

it('puts failure and recovery first, leaving the full generation brief in settings', () => {
  const current = job({ status: 'proposed', design: { ...job().design, skill: 'brand_voice', schedule: { kind: 'once' }, instructions: 'Internal generation specification', safeguards: [], findings: [] }, runs: [{ id: 'failed', status: 'failed', dryRun: true, startedAt: '2026-12-02T10:00:00Z', error: 'Provider returned invalid data', issues: [] }] });
  const html = renderToStaticMarkup(createElement(JobPanel, { job: current, onChange: () => {} }));
  expect(html.indexOf('Provider returned invalid data')).toBeLessThan(html.indexOf('Retry generation'));
  expect(html).not.toContain('Internal generation specification');
  expect(html).not.toContain('Spending is limited');
  expect(html).toContain('Reject');
});
it('does not offer a second plan approval beside a trial-result review', () => {
  const current = job({ status: 'proposed', runs: [{ id: 'review', status: 'needs_review', dryRun: true, startedAt: '2026-12-02T10:00:00Z' }] });
  expect(queueFor(current)).toHaveLength(1); expect(queueFor(current)[0].target.kind).toBe('run');
});

it('shows one directory and a single handoff instruction without opening another page',()=>{
  const reason = 'Choose the category that best fits.';
  const opportunity = { id:'one', updatedAt:'2026-12-16T00:00:00Z', runId:'run', status:'approved', opportunityUrl:'https://directory.example/add', targetUrl:'https://playbound.club/',
    values:{listing_cost:'free'}, sources:[], submission:{state:'manual',receipt:{handoff:{expiresAt:'2099-01-01T00:00:00Z'},stop:{step:1,reasons:[reason]}}} };
  const current = job({opportunities:[{...opportunity,id:'two',submission:undefined},opportunity]});
  const html = renderToStaticMarkup(createElement(JobPanel,{job:current,onChange:()=>{}}));
  expect(html).toContain('data-opportunity-id="one"');
  expect(html).not.toContain('data-opportunity-id="two"');
  expect(html).toContain('Open form here');
  expect(html).not.toContain('Fill in my browser');
  expect(html.split('Receipt &amp; tracking')[0]).not.toContain('Stopped at step 1');
  expect(html).not.toContain('href="https://directory.example/add"');
});
