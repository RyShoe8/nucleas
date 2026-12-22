import { expect, it } from 'vitest';
import { linkNeedsAction, opportunityEvidence, opportunityInView } from './linkAttention';
import { queueFor } from './workQueue';
import type { JobView, JobRunView } from '@/lib/jobs/jobs';
import type { LinkOpportunityView } from '@/lib/jobs/linkOpportunities';

it('keeps recommendations and approved placements awaiting submission in human review', () => {
    expect(['recommended', 'approved'].filter(linkNeedsAction)).toEqual(['recommended', 'approved']);
    for (const status of ['saved', 'submitted', 'live', 'rejected', 'submission_rejected', 'removed', 'expired', 'nonexistent']) expect(linkNeedsAction(status)).toBe(false);
});

it('keeps unavailable and rejected pages in History, not Current, even from the latest run',()=>{
    const entry={id:'dead',runId:'latest',status:'nonexistent'} as LinkOpportunityView;
    expect(opportunityInView(entry,'current',{runId:'latest'})).toBe(false);
    expect(opportunityInView(entry,'history')).toBe(true);
    expect(opportunityInView({...entry,status:'rejected'},'current')).toBe(false);
    expect(opportunityInView({...entry,status:'saved'},'current')).toBe(false);
    expect(opportunityInView({...entry,status:'saved'},'saved')).toBe(true);
    expect(opportunityInView({...entry,status:'approved'},'current')).toBe(true);
    expect(opportunityInView({...entry,status:'approved'},'current',{runId:'new-run'})).toBe(false);
    expect(opportunityInView(entry,'current',{focusId:'dead'})).toBe(true);
});

it('does not label an old candidate with missing-field checks from its replacement',()=>{
    const opportunity={opportunityUrl:'https://old.example/submit',values:{opportunity_url:'https://old.example/submit',submission_copy:'Saved copy'},sources:['https://old.example/']} as unknown as LinkOpportunityView;
    const run={error:'No verified candidate',issues:[{record:0,field:'submission_copy',problem:'Submission copy is missing.'}],output:{records:[{values:{opportunity_url:'https://new.example/'},sources:[]}],summary:'',gaps:[]},review:null} as unknown as JobRunView;
    expect(opportunityEvidence(run,opportunity)).toMatchObject({error:null,issues:[],output:{records:[{values:opportunity.values}]}});
    run.output!.records.push({values:opportunity.values,sources:opportunity.sources});
    run.issues.push({record:1,field:'opportunity_url',problem:'HTTP 404'});
    expect(opportunityEvidence(run,opportunity).issues).toEqual([{record:0,field:'opportunity_url',problem:'HTTP 404'}]);
});

it('offers one link action instead of a duplicate run approval, and clears deferred work', () => {
    const job = { id: 'job', status: 'active', updatedAt: '2026-11-30', design: { skill: 'link_building' }, runs: [{ id: 'run', status: 'needs_review', startedAt: '2026-11-30' }], opportunities: [{ id: 'link', runId: 'run', status: 'recommended', updatedAt: '2026-11-30', values: {} }] } as unknown as JobView;
    expect(queueFor(job)).toHaveLength(1);
    expect(queueFor(job)[0].target).toEqual({ kind: 'opportunity', id: 'link' });
    job.opportunities[0].status = 'saved';
    expect(queueFor(job)).toEqual([]);
    job.opportunities = [];
    expect(queueFor(job)[0].target).toEqual({ kind: 'run', id: 'run' });
});
