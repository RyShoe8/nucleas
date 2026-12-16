import type {PublicSubmissionResult} from '../submissions/publicForm';
type Attempt={attemptId?:string|null;startedAt?:Date|null;finishedAt?:Date|null;state?:string|null;receipt?:PublicSubmissionResult|null};
type Listing={jobId:unknown;opportunityUrl:string;submission?:Attempt|null;history:{submission?:Attempt|null}[]};
function totals(){
    return {attempts:0,confirmed:0,assisted:0,pending:0,uncertain:0,handoffs:0,repeated:0,security:0,unknown:0,costMicros:0,
        inspected:0,used:0,learned:0,screens:new Map<string,boolean>(),sites:new Set<string>(),stalls:new Map<string,number>()};
}
function summarize(t:ReturnType<typeof totals>){
    return {...t,screens:t.screens.size,agreement:[...t.screens.values()].filter(Boolean).length,sites:t.sites.size,stalls:[...t.stalls].sort((a,b)=>b[1]-a[1]).slice(0,5),
        costPerReceipt:t.confirmed&&!t.unknown?t.costMicros/t.confirmed:null};
}
// A return to the same retained browser is a segment of an attempt. The same
// receipt can also be copied into history on close or explicit retry.
export function listingMetrics(rows:Listing[],since:Date,until:Date,boundary?:Date){
    const groups=new Map<string,Map<string,Attempt[]>>();
    for(const row of rows){
        const job=String(row.jobId);
        const attempts=groups.get(job)??new Map<string,Attempt[]>();
        groups.set(job,attempts);
        for(const item of [...row.history.map(h=>h.submission),row.submission]){
            if(!item?.startedAt)continue;
            const id=row.opportunityUrl+'|'+(item.attemptId||item.startedAt.toISOString());
            const list=attempts.get(id)??[];
            if(!list.some(s=>s.startedAt?.getTime()===item.startedAt?.getTime() && s.finishedAt?.getTime()===item.finishedAt?.getTime()))list.push(item);
            attempts.set(id,list);
        }
    }
    const result=new Map<string,{before:ReturnType<typeof summarize>;after:ReturnType<typeof summarize>}>();
    for(const [job,attempts] of groups){
        const before=totals(),after=totals();
        for(const [id,parts] of attempts){
            parts.sort((a,b)=>a.startedAt!.getTime()-b.startedAt!.getTime());
            const start=parts[0].startedAt!;
            if(start<since||start>until)continue;
            const t=boundary&&start<boundary?before:after;
            t.attempts++;
            try{t.sites.add(new URL(id.split('|')[0]).hostname.replace(/^www\./,''));}catch{}
            const last=parts.at(-1)!;
            let unknown=false,human=0;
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
            if(unknown)t.unknown++;
            t.repeated+=Math.max(0,human-1);
            if(last.state==='uncertain'||last.receipt?.status==='uncertain')t.uncertain++;
            else if(last.receipt?.status==='submitted'&&last.receipt.confirmation){
                t.confirmed++;
                if(human)t.assisted++;
                if(last.receipt.progress==='awaiting_moderation')t.pending++;
            }
        }
        if(before.attempts||after.attempts)result.set(job,{before:summarize(before),after:summarize(after)});
    }
    return result;
}
