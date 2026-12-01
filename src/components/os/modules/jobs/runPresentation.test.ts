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
