type Sample = {
    status:string;
    dryRun?:boolean|null;
    startedAt:Date;
    finishedAt?:Date|null;
    outcomeKind?:string|null;
    decidedByUserId?:unknown;
    costMicros?:number|null;
    costUnknown?:boolean|null;
    review?:{verdict?:string|null}|null;
};

// Attempts are attributed to their start time. Progress, trials and pending decisions
// are never counted as delivered work. No extrapolation from missing receipts.
export function runBenchmark(samples:Sample[]){
    let attempts=0,progress=0,failed=0,rejected=0,waiting=0,running=0,completed=0,reviewed=0,human=0,cost=0,unknown=0;
    const durations:number[]=[];
    for(const r of samples){
        if(r.dryRun)continue;
        attempts++;
        if(r.decidedByUserId)human++;
        if(r.status==='running'){running++;continue;}
        if(r.status==='needs_review'){waiting++;continue;}
        if(r.costUnknown||r.costMicros==null||!Number.isFinite(r.costMicros))unknown++;
        else cost+=r.costMicros;
        if(r.status==='failed')failed++;
        else if(r.status==='rejected')rejected++;
        else if(r.status==='completed'){
            if(r.outcomeKind==='research_progress')progress++;
            else{
                completed++;
                if(r.decidedByUserId||r.review?.verdict==='pass')reviewed++;
            }
        }
        if(r.finishedAt&&r.finishedAt>=r.startedAt)durations.push(r.finishedAt.getTime()-r.startedAt.getTime());
    }
    durations.sort((a,b)=>a-b);
    const resolved=failed+rejected+progress+completed;
    return {attempts,resolved,completed,reviewed,failed,rejected,progress,running,waiting,human,unknown,
        rate:resolved?completed/resolved:null,
        perCompletion:completed&&!unknown?cost/completed:null,
        timed:durations.length,medianMs:durations.length?(durations[Math.floor((durations.length-1)/2)]+durations[Math.floor(durations.length/2)])/2:null};
}
export function compareRuns(samples:Sample[],start:Date,boundary:Date,end:Date){
    return {
        before:runBenchmark(samples.filter(r=>r.startedAt>=start&&r.startedAt<boundary)),
        after:runBenchmark(samples.filter(r=>r.startedAt>=boundary&&r.startedAt<end))
    };
}
export function blockerGroup(error = '') {
  if (/budget cannot reserve|budget exhausted|spend cap/i.test(error)) return 'Budget admission';
  if (/HTTP (?:402|429|5\d\d)|rate.limit|endpoint|provider.*credit/i.test(error)) return 'Provider availability';
  if (/unsupported control|missing capability|no (?:available )?(?:connector|adapter) for/i.test(error)) return 'Capability gap';
  if (/formatting|JSON|expected object|output token|incomplete strategy/i.test(error)) return 'Model output';
  if (/review.*could not complete|reviewer.*unavailable/i.test(error)) return 'Review unavailable';
  if (/eligibility|verified link|qualified|qualification|evidence/i.test(error)) return 'Research and verification';
  if (/timed out|expired|lease/i.test(error)) return 'Interrupted execution';
  return 'Other or unknown';
}

const guidance:Record<string,string>={
    'Budget admission':'Reconcile reservations and verify available budget before resuming.',
    'Provider availability':'Check provider availability and fallback routing with simulated failures.',
    'Model output':'Replay malformed responses through validation and recovery. Keep incomplete results out of delivery.',
    'Research and verification':'Separate exhausted searches from missing evidence and failed verification. Replay the saved checks with both eligible and ineligible candidates.',
    'Review unavailable':'Resume the saved review independently and verify no duplicate research or delivery.',
    'Capability gap':'Identify a missing reusable action and test its permission checks, handoff and confirmation.',
    'Interrupted execution':'Test resuming from the last verified step after interruption without repeating writes.'
};
type Failure={jobId:unknown;_id:unknown;startedAt:Date;status:string;dryRun?:boolean|null;blocker?:string|null;error?:string|null};
export function repeatedFailures(runs:Failure[],boundary?:Date,start?:Date,end?:Date){
    const families=new Map<string,Failure[]>();
    for(const r of runs){
        if(r.dryRun||r.status!=='failed'||(start&&r.startedAt<start)||(end&&r.startedAt>=end))continue;
        const group=r.blocker&&Object.hasOwn(guidance,r.blocker)?r.blocker:blockerGroup(r.error||'');
        const family=families.get(group)??[];
        family.push(r);
        families.set(group,family);
    }
    return [...families.entries()].filter(([,list])=>list.length>=2).map(([reason,list])=>{
        list.sort((a,b)=>b.startedAt.getTime()-a.startedAt.getTime());
        const before=boundary?list.filter(r=>r.startedAt<boundary).length:null;
        return {
            reason,count:list.length,before,after:before===null?null:list.length-before,
            next:guidance[reason]??'Inspect the saved errors and verify whether they have a shared cause.',
            examples:list.slice(0,3).map(r=>({jobId:String(r.jobId),runId:String(r._id)}))
        };
    }).sort((a,b)=>b.count-a.count);
}

// Translate recurring diagnostics to bounded instructions. Do not copy page text,
// identifiers, candidate claims or model responses into this part of the next brief.
export function researchLessons(recent:ReadonlyArray<{status:string;error?:string|null;blocker?:string|null;issues?:unknown;output?:{gaps?:unknown}|null}>){
    const playbook=[
        [/quote|quotation|verbatim|exact passage/i,'Capture the exact supporting passage and its URL while the page is open. Verify it against the same page before drafting.'],
        [/eligib|free (?:tier|listing)|submission path|verified link/i,'Inspect the actual submission route, eligibility and cost before spending time on copy. Pivot if the terms cannot be verified.'],
        [/bluesky|site.to.profile|social profile/i,'Check the official website for a link to the business profile before researching the rest of the record.'],
        [/dated|announcement|growth|milestone/i,'Start with a dated primary announcement in the required window. Verify that it belongs to the same business.'],
        [/JSON|formatting|expected object|output token|model output/i,'Reserve space for the complete structured answer. Keep descriptions short, respect field types and omit commentary outside the requested format.'],
        [/duplicate|repeat candidate|already (?:listed|submitted|used)/i,'Compare normalized domains with prior outcomes before opening a new lead.']
    ] as const;
    const failures=recent.filter(r=>r.status==='failed'||r.status==='rejected');
    const lessons=playbook.filter(([test])=>failures.filter(r=>test.test([r.blocker,r.error,JSON.stringify(r.issues),JSON.stringify(r.output?.gaps)].join(' ').slice(0,6000))).length>=2)
        .slice(0,3).map(([,tip])=>tip);
    return lessons.length?'Repeated failures in recent attempts. Apply only checks relevant to the current brief. '+lessons.join(' '):'';
}
