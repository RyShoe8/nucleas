import { expect, it } from 'vitest';
import { linkNeedsAction, opportunityEvidence, opportunityInView } from './linkAttention';
import { attentionQueue, queueFor } from './workQueue';
import type { JobView } from './JobPrimitives';
import type { JobRunView, LinkOpportunityView } from './JobPrimitives';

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

it('keeps dismissed link items hidden after a new run, showing only what changed since', () => {
    const opportunity = (id: string, updatedAt: string) => ({ id, runId: 'r', status: 'recommended', values: {}, updatedAt }) as unknown as LinkOpportunityView;
    const job = { id: 'j', status: 'active', runs: [], design: { skill: 'link_building' }, opportunities: [opportunity('old', '2026-12-01T10:00:00.000Z'), opportunity('new', '2026-12-02T10:00:00.000Z')] } as unknown as JobView;
    expect(attentionQueue({ ...job, attentionDismissed: true })).toEqual([]);
    expect(attentionQueue({ ...job, attentionDismissedAt: '2026-12-01T12:00:00.000Z' }).map(item => item.key)).toEqual(['j:link:new']);
    expect(attentionQueue(job)).toHaveLength(queueFor(job).length);
});
