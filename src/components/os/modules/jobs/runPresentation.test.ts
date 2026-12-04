import { expect, it } from 'vitest';
import { requestedRunNotice } from './runPresentation';
import type { JobRunView } from './JobPrimitives';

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
