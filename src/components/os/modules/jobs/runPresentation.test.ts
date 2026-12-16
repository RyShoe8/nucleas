import { expect, it } from 'vitest';
import { failedRunSummary, requestedRunNotice } from './runPresentation';
import type { JobRunView } from './JobPrimitives';

it('uses the failed evidence check and recorded steps for the Browse research retry', () => {
    const run = {
        status: 'failed', error: 'No verified link-building opportunity found. Invalid candidates were excluded.',
        progress: ['Re-researching with gpt-6.2-sol', 'Reading browse.fyi', 'Opening browse.fyi in a browser',
            'Searching the web for “site:browse.fyi "PlayBound" OR "playbound.club"”', 'Reading browse.fyi'],
        issues: [{ record: 0, problem: 'None of the passages quoted as evidence appear on https://browse.fyi/submit/. Quote text you actually read on that page.' }],
    } as JobRunView;
    expect(failedRunSummary(run)).toEqual({
        reason: 'None of the supporting quotes matched the text Nucleas read on browse.fyi.',
        tried: 'Searched for “PlayBound” on browse.fyi, checked the site, and retried the research.',
    });
    expect(requestedRunNotice(run)).toContain('supporting quotes');
});

it('keeps a provider failure distinct from earlier candidate issues and avoids invented steps', () => {
    const run = { status: 'failed', error: 'Reviewer unavailable', issues: [{ record: 0, problem: 'Missing quote' }] } as JobRunView;
    expect(failedRunSummary(run)).toEqual({ reason: 'Reviewer unavailable', tried: '' });
    expect(failedRunSummary({ ...run, status: 'completed' })).toBeNull();
});

it('follows the requested run through queued work and immediate failure, rather than leaving a success notice',()=>{
    const run={status:'running',progressState:{label:'Queued · waiting for a worker'}} as JobRunView;
    expect(requestedRunNotice(run)).toContain('Queued');
    run.status='failed'; run.error='Provider credits depleted';
    expect(requestedRunNotice(run)).toContain('Provider credits depleted');
    expect(requestedRunNotice(run)).not.toContain('Progress will appear');
    run.status='needs_review';
    expect(requestedRunNotice(run)).toContain('ready for review');
});
it('identifies a fast completed check by its own completion time and outcome',()=>{
    const run={status:'completed',finishedAt:'2026-12-04T16:20:51Z',output:{summary:'No new deals.'}} as JobRunView;
    const notice=requestedRunNotice(run);
    expect(notice).toContain(new Date(run.finishedAt!).toLocaleString());
    expect(notice).toContain('No new deals.');
});
