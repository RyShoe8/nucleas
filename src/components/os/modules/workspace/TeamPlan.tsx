'use client';
import { askConfirm } from '@/lib/os/askConfirm';
import {useEffect,useState,useRef} from 'react';
import {delegate,type Person,type Assignment} from '@/lib/work/delegation';
import type {WorkAgreement} from '@/lib/work/agreements';
import type {CreatedWork} from '@/lib/work/submissions';

interface Batch{id:string;automatic?:boolean;problem?:string;rows:{stage:number;agreement:WorkAgreement;status:string;created?:CreatedWork;ready:boolean;complete:boolean}[]}
async function send(companyId:string,input:object){
    const response=await fetch('/api/os/work',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({companyId,...input})});
    const body=await response.json();
    if(!response.ok)throw Error(body.error||'Could not update the team plan.');
    return body.batch as Batch|null;
}
export default function TeamPlan({companyId,people,request,assetIds,level,open,disabled,onReview}:{onReview:(active:boolean)=>void;companyId:string;people:Person[];request:string;level:WorkAgreement['level'];assetIds:string[];open:(created:CreatedWork)=>void;disabled:boolean}){
    const [plan,setPlan]=useState<Assignment[]>(),[batch,setBatch]=useState<Batch|null>(null);
    const [error,setError]=useState(''),[busy,setBusy]=useState(true);
    const key=useRef('');
    const [started,setStarted]=useState(false);
    const reviewing=Boolean(plan||batch&&started);
    useEffect(()=>{onReview(reviewing);return ()=>onReview(false)},[onReview,reviewing]);
    useEffect(()=>{
        let live=true;
        send(companyId,{team:'status'}).then(b=>{if(live)setBatch(b)}).catch(()=>{if(live)setError('Team plans unavailable.')}).finally(()=>{if(live)setBusy(false)});
        return ()=>{live=false};
    },[companyId]);
    const suggested=delegate(request,people);
    async function update(action:'start'|'refresh'|'close'|'assign'){
        if(busy||disabled)return;
        setBusy(true);setError('');
        try{
            if(action==='close'){await send(companyId,{team:'close',id:batch?.id});setBatch(null);setStarted(false);setPlan(undefined);key.current='';return;}
            let current=batch;
            if(action==='start'){
                key.current||=crypto.randomUUID();
                current=await send(companyId,{team:'start',automatic:true,key:key.current,steps:plan?.map(({member,task,stage})=>({stage,agreement:{role:member.role,assignedMemberId:member.id,outcome:task,mode:'once',assetIds,level,standard:'Provide a verified result with sources and limitations for review. Do not publish or send anything externally.'}}))});
                setBatch(current);setStarted(true);setPlan(undefined);
            }
            if(current&&action!=='refresh'){
                const pending=current.rows.flatMap((r,i)=>r.ready?[i]:[]);
                for(let n=0;n<pending.length;n+=3){
                    const results=await Promise.allSettled(pending.slice(n,n+3).map(index=>send(companyId,{team:'assign',id:current!.id,index})));
                    const failed=results.find(r=>r.status==='rejected');
                    if(failed)setError(failed.reason?.message||'Check the assignment before retrying.');
                }
                window.dispatchEvent(new Event('nucleas:jobs-changed'));
            }
            setBatch(await send(companyId,{team:'status'}));
        }catch(e){setError(e instanceof Error?e.message:'Refresh to check what was saved.');}
        finally{setBusy(false);}
    }
    const locked=disabled||busy;
    if(!batch&&!plan&&!suggested.length&&!error)return null;
    return <section className="ui-card space-y-3 p-4 text-sm">
        <strong>Team plan</strong>
        {batch?<>{batch.rows.map((r,i)=><div key={i} className="flex items-center justify-between gap-3"><span>Step {r.stage+1} · {people.find(p=>p.id===r.agreement.assignedMemberId)?.name||r.agreement.role} · {r.agreement.outcome}</span>
            {r.created?<button className="ui-button" type="button" onClick={()=>open(r.created!)}>Open · {r.status}</button>:r.ready?'Ready':r.status}</div>)}
            {batch.problem&&<p role="alert">{batch.problem}</p>}
            <p>{batch.automatic?'Nucleas prepares the next step automatically once earlier results are accepted or changes merge.':batch.rows.every(r=>r.created)?'All assignments prepared.':'Review earlier results before preparing the next step.'}</p>
            <button type="button" className="ui-button" disabled={locked} onClick={()=>void update('refresh')}>Refresh progress</button>
            {batch.rows.some(r=>r.ready)&&<button type="button" className="ui-button-primary" disabled={locked} onClick={()=>void update('assign')}>Prepare ready assignments</button>}
            <button type="button" className="ui-button" disabled={locked} onClick={async()=>{if(await askConfirm('Close the plan and drop waiting steps? Existing assignments will stay active.',{confirm:'Close plan',danger:true}))void update('close')}}>Close plan</button>
        </>:plan?<><p>Assignments in the same step can start together. Later steps start automatically after earlier results pass review. External changes still need approval.</p>
            {plan.map((r,i)=><div className="space-y-1" key={i}><label>Step {r.stage+1} · <select className="ui-control" disabled={locked} value={r.member.id} onChange={e=>{const member=people.find(p=>p.id===e.target.value);if(member)setPlan(plan.map((p,n)=>n===i?{...p,member}:p))}}>{people.map(p=><option key={p.id} value={p.id}>{p.name} · {p.role}</option>)}</select></label>
                <textarea data-voice-draft={r.member.id} aria-label={'Assignment for '+r.member.name} minLength={10} maxLength={3000} disabled={locked} className="ui-control w-full" value={r.task} onChange={e=>setPlan(plan.map((p,n)=>n===i?{...p,task:e.target.value}:p))}/></div>)}
            <button className="ui-button-primary" type="button" disabled={locked||plan.some(p=>p.task.trim().length<10)} onClick={()=>void update('start')}>Prepare team assignments</button>
            <button type="button" className="ui-button" disabled={locked} onClick={()=>setPlan(undefined)}>Back</button>
        </>:suggested.length>0&&<button className="ui-button-primary" type="button" disabled={locked} onClick={()=>setPlan(suggested)}>Review {suggested.length} assignments</button>}
        {error&&<p role="alert">{error}</p>}
    </section>
}
