import type {PublicSubmissionResult} from '../submissions/publicForm';
type Attempt={executor?:string|null;attemptId?:string|null;startedAt?:Date|null;finishedAt?:Date|null;state?:string|null;receipt?:PublicSubmissionResult|null};
type LocalVisit={_id:unknown; opportunityId:unknown; startedAt:Date; assisted?:boolean|null};
type Listing={_id?:unknown; submittedAt?:Date|null;jobId:unknown;opportunityUrl:string;submission?:Attempt|null;history:{submission?:Attempt|null}[]};
type PilotObservation = { site:string; executor:'local'|'worker'|'unknown'; before:boolean; confirmed:boolean; handoffs:number|null; cost:number|null };
function totals(){
    return {attempts:0,local:0,localUnsent:0,localAssisted:0,confirmed:0,assisted:0,manual:0,unattended:0,unattributed:0,pending:0,uncertain:0,handoffs:0,repeated:0,security:0,unknown:0,costMicros:0,
        elapsed:[] as number[],humanWait:[] as number[],reasons:new Map<string,number>(),gapSites:new Map<string,Set<string>>(),
        inspected:0,used:0,learned:0,screens:new Map<string,boolean>(),sites:new Set<string>(),stalls:new Map<string,number>()};
}
function summarize(t:ReturnType<typeof totals>){
    const percentile=(values:number[],fraction:number)=>values.length?values.slice().sort((a,b)=>a-b)[Math.ceil(fraction*values.length)-1]:null;
    return {...t,elapsed:{count:t.elapsed.length,median:percentile(t.elapsed,.5),p95:percentile(t.elapsed,.95)},
        humanWait:{count:t.humanWait.length,median:percentile(t.humanWait,.5),p95:percentile(t.humanWait,.95)},
        reasons:[...t.reasons].sort((a,b)=>b[1]-a[1]).slice(0,5),
        gapSites:[...t.gapSites].filter(([,sites])=>sites.size>=2).map(([key,sites])=>({key,count:sites.size})),screens:t.screens.size,agreement:[...t.screens.values()].filter(Boolean).length,sites:t.sites.size,stalls:[...t.stalls].sort((a,b)=>b[1]-a[1]).slice(0,5),
        costPerReceipt:t.confirmed&&!t.unknown?t.costMicros/t.confirmed:null};
}
// A return to the same retained browser is a segment of an attempt. The same
// receipt can also be copied into history on close or explicit retry.
export function listingMetrics(rows:Listing[],since:Date,until:Date,boundary?:Date, gaps?:CapabilityGaps, visits:LocalVisit[]=[]){
    const opened=new Map<string,LocalVisit[]>();
    for(const visit of visits){
        const key=String(visit.opportunityId);
        const group=opened.get(key)??[];
        group.push(visit);
        opened.set(key,group);
    }
    const local=new Map<string,LocalVisit>();
    const manual=new Map<string,Date[]>();
    const groups=new Map<string,Map<string,Attempt[]>>();
    for(const row of rows){
        const job=String(row.jobId);
        if(row.submittedAt && row.submittedAt>=since && row.submittedAt<=until && row.submission?.state==='submitted' && !row.submission.receipt?.confirmation){
            const records=manual.get(job)??[];
            records.push(row.submittedAt);
            manual.set(job,records);
        }
        const attempts=groups.get(job)??new Map<string,Attempt[]>();
        groups.set(job,attempts);
        // Join the extension's first observation to the actual send, if one
        // exists. A missing send stays in the denominator with no receipt.
        for(const visit of opened.get(String(row._id))??[]){
            const id=row.opportunityUrl+'|'+String(visit._id);
            local.set(id,visit);
            if(!attempts.has(id))attempts.set(id,[]);
        }
        for(const item of [...row.history.map(h=>h.submission),row.submission]){
            if(!item?.startedAt)continue;
            const id=row.opportunityUrl+'|'+(item.attemptId||item.startedAt.toISOString());
            const list=attempts.get(id)??[];
            if(!list.some(s=>s.startedAt?.getTime()===item.startedAt?.getTime() && s.finishedAt?.getTime()===item.finishedAt?.getTime()))list.push(item);
            attempts.set(id,list);
        }
    }
    const result=new Map<string,{before:ReturnType<typeof summarize>;after:ReturnType<typeof summarize>;pilot?:ReturnType<typeof comparePilot>}>();
    for(const [job,attempts] of groups){
        const before=totals(),after=totals();
        const sample:PilotObservation[]=[];
        for(const date of manual.get(job)??[])(boundary&&date<boundary?before:after).manual++;
        for(const [id,parts] of attempts){
            parts.sort((a,b)=>a.startedAt!.getTime()-b.startedAt!.getTime());
            const visit=local.get(id);
            const start=visit&&(!parts.length||visit.startedAt<parts[0].startedAt!)?visit.startedAt:parts[0].startedAt!;
            if(start<since||start>until)continue;
            const t=boundary&&start<boundary?before:after;
            t.attempts++;
            let site='';
            try{site=new URL(id.split('|')[0]).hostname.replace(/^www\./,'');t.sites.add(site);}catch{}
            const costAtStart=t.costMicros;
            const confirmedAtStart=t.confirmed;
            const last=parts.at(-1);
            // Local involvement is known at the attempt level only. Never
            // invent a handoff count or waiting duration from that boolean.
            if(visit||last?.executor==='local')t.local++;
            if(visit?.assisted)t.localAssisted++;
            if(!last){
                t.localUnsent++;
                if(boundary)sample.push({site,executor:'local',before:t===before,confirmed:false,handoffs:null,cost:0});
                continue;
            }
            let unknown=false,human=0;
            const first=parts.flatMap(part=>part.receipt?.modelPath??[]).find(step=>step.blocker)?.blocker;
            if(first){
                t.reasons.set(first,1+(t.reasons.get(first)??0));
                if(first==='invalid_choice'||first==='unsupported_control'){
                    const sites=t.gapSites.get(first)??new Set<string>();
                    try{sites.add(new URL(id.split('|')[0]).hostname.replace(/^www\./,''));}catch{}
                    t.gapSites.set(first,sites);
                }
            }
            let wait=0;
            let timed=!!last.finishedAt && !visit?.assisted;
            for(let i=1;i<parts.length;i++){
                const previous=parts[i-1];
                if(!previous.finishedAt || previous.finishedAt>parts[i].startedAt!)timed=false;
                else if(previous.receipt?.handoff)wait+=parts[i].startedAt!.getTime()-previous.finishedAt.getTime();
            }
            if(timed&&last.finishedAt&&!last.receipt?.handoff && last.finishedAt>=start){
                const duration=last.finishedAt.getTime()-start.getTime()-wait;
                if(duration>=0)t.elapsed.push(duration);
                if(wait)t.humanWait.push(wait);
            }
            for(const part of parts){
                const r=part.receipt;
                if(!r || r.costMicros==null || r.modelPath?.some(m=>!m.free&&m.costMicros==null))unknown=true;
                t.costMicros+=r?.costMicros??0;
                if(r?.handoff){
                    human++; t.handoffs++;
                    if(/captcha|security check|bot challenge/i.test(r.message))t.security++;
                }
                for(const e of r?.operator??[]){
                    if(e.visual)t.inspected++;
                    if(e.method==='learned')t.learned++;
                    if(e.geometry?.shadow&&!t.screens.has(e.geometry.layout))t.screens.set(e.geometry.layout,e.geometry.match);
                    if(e.method==='vision')t.used++;
                    if(e.changed===false)t.stalls.set(e.executed,(t.stalls.get(e.executed)??0)+1);
                }
            }
            if (t === after && first && (human || last.receipt?.status !== 'submitted')) {
                gaps?.observe(first, id.split('|')[0], job, human);
            }
            if(unknown)t.unknown++;
            t.repeated+=Math.max(0,human-1);
            if(last.state==='uncertain'||last.receipt?.status==='uncertain')t.uncertain++;
            else if(last.receipt?.status==='submitted'&&last.receipt.confirmation){
                t.confirmed++;
                if(human||visit?.assisted)t.assisted++;
                else if(last.executor==='worker')t.unattended++;
                else t.unattributed++;
                if(last.receipt.progress==='awaiting_moderation')t.pending++;
            }
            if(boundary) sample.push({site,executor:visit?'local':last.executor==='local'||last.executor==='worker'?last.executor:'unknown',
                before:t===before,confirmed:t.confirmed>confirmedAtStart,handoffs:visit||last.executor==='local'?null:human,cost:unknown?null:t.costMicros-costAtStart});
        }
        if(before.attempts||after.attempts||before.manual||after.manual)result.set(job,{
            before:summarize(before),after:summarize(after),...(boundary?{pilot:comparePilot(sample)}:{})
        });
    }
    return result;
}

// Compare like-for-like destinations and executors within a responsibility.
// All attempts remain in the main report. Samples cannot enable rollout.
export function comparePilot(attempts:PilotObservation[]) {
    const key=(x:PilotObservation)=>x.executor+'|'+x.site;
    const known=attempts.filter(x=>x.site && x.executor!=='unknown');
    const old=new Set(known.filter(x=>x.before).map(key));
    const shared=new Set(known.filter(x=>!x.before&&old.has(key(x))).map(key));
    const matched=known.filter(x=>shared.has(key(x)));
    const count=(group:PilotObservation[])=>{
        const receipts=group.filter(x=>x.confirmed).length;
        const handoffs=group.some(x=>x.handoffs===null)?null:group.reduce((n,x)=>n+(x.handoffs??0),0);
        return {
            attempts:group.length, receipts, sites:new Set(group.map(x=>x.site)).size,
            rate:group.length?receipts/group.length:null,
            handoffsPerAttempt:group.length&&handoffs!==null?handoffs/group.length:null,
            costPerReceipt:receipts && group.every(x=>x.cost!==null)?group.reduce((n,x)=>n+(x.cost??0),0)/receipts:null,
        };
    };
    const before=count(matched.filter(x=>x.before)),after=count(matched.filter(x=>!x.before));
    const change=before.rate===null||after.rate===null?null:after.rate-before.rate;
    const cost=before.costPerReceipt===null||after.costPerReceipt===null?null:after.costPerReceipt<=before.costPerReceipt;
    return {before,after,change,cost,unmatched:attempts.length-matched.length,
        enough:after.attempts>=30&&after.sites>=5,
        byExecutor:(['local','worker','unknown'] as const).map(executor=>({executor,
            ...count(attempts.filter(x=>!x.before && x.executor===executor))})).filter(x=>x.attempts)};
}

// Only fixed vocabulary can cross from a directory into an engineering request.
// Build once per organization report, so a repeated handback, path or job cannot
// create multiple requests for the same limitation.
const scenarios = {
    invalid_choice: {
        title: 'Find and verify directory choices',
        fixture: 'Use a free form with 440 categories, two matching labels in different groups, and a disabled paid entry. Reorder the list after inspection.',
        expected: 'Re-read the live list and verify the approved selection. Ask for a choice on ambiguity. Removing the option must produce zero sends.',
    },
    unsupported_control: {
        title: 'Handle controls the browser cannot reach',
        fixture: 'Use a free multi-step form that reveals a required accessible custom control after the first choice. Keep one user-edited field.',
        expected: 'Detect the newly visible control and verify its state. Preserve edits. If inaccessible, identify just the blocked field and retain the session.',
    },
};
export class CapabilityGaps {
    private readonly groups = new Map<keyof typeof scenarios, { sites:Set<string>; jobs:Set<string>; attempts:number; handoffs:number }>();
    observe(reason:string, url:string, job:string, handoffs:number) {
        if (reason !== 'invalid_choice' && reason !== 'unsupported_control') return;
        let site:string;
        try {
            const dest = new URL(url);
            if (!['https:', 'http:'].includes(dest.protocol)) return;
            site = dest.hostname.replace(/^www\./,'');
        } catch { return; }
        const group = this.groups.get(reason) ?? { sites:new Set<string>(), jobs:new Set<string>(), attempts:0, handoffs:0 };
        group.sites.add(site);
        group.jobs.add(job);
        group.attempts++;
        group.handoffs += handoffs;
        this.groups.set(reason, group);
    }
    proposals() {
        return [...this.groups].filter(([,g]) => g.sites.size >= 2).map(([key,g]) => {
            const {title, fixture, expected} = scenarios[key];
            const impact = g.attempts+' affected attempts across '+g.sites.size+' sites and '+g.jobs.size+' responsibilities, with '+g.handoffs+' handoffs.';
            const request = [
                'Prepare one approval-held engineering plan for Nucleas. '+title+'.', impact,
                'Reproduce the suspected gap in an isolated fixture. '+fixture,
                'Acceptance test. '+expected, 'Check local and remote behavior and existing tests first. If already supported, explain why.',
                'Preserve human verification and permissions. Do not run live jobs, write code or submit anything.',
            ].join('\n');
            return {key,title,impact,fixture,expected,request,attempts:g.attempts};
        }).sort((a,b)=>b.attempts-a.attempts);
    }
}
