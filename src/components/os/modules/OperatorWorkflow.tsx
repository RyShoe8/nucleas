'use client';
import {useEffect,useState} from 'react';
import {abstractControls,type DesktopFrame} from '@/lib/operator/desktop';
import {approvedNavigation,observe,compile,goal,labelKey,type Objective,type Run,type Tool} from '@/lib/operator/workflow';
import {execute} from '@/lib/operator/execute';

type Props={company:string;member:string;work?:string;frame:DesktopFrame;task:string;allowPaid:boolean;busy:boolean;
    active:(c:AbortController)=>void;setFrame:(frame:DesktopFrame)=>void;setBusy:(v:boolean)=>void;setMessage:(v:string)=>void};
type Library={runs:Run[];tools:Tool[];manager:boolean};
async function post(path:string,body:object,signal:AbortSignal){
    const response=await fetch('/api/os/'+path,{signal,method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
    const data=await response.json();
    signal.throwIfAborted();
    if(!response.ok)throw Error(data.error||'Unable to save. Reload the checkpoint.');
    return data;
}
export default function OperatorWorkflow({company,member,work,frame,task,allowPaid,busy,active,setFrame,setBusy,setMessage}:Props){
    const app=frame.app!.toLowerCase();
    const [library,setLibrary]=useState<Library>(),[target,setTarget]=useState(''),[state,setState]=useState<Objective['state']>('visible');
    const [name,setName]=useState(''),[gap,setGap]=useState(''),[version,reload]=useState(0);
    const [labels,setLabels]=useState<Record<string,string>>({});
    useEffect(()=>{
        let mounted=true;
        void Promise.all(frame.controls.map(async c=>[await labelKey(c.label),c.label])).then(pairs=>{
            if(mounted)setLabels(Object.fromEntries(pairs));
        });
        return ()=>{mounted=false;};
    },[frame]);
    const [progress,setProgress]=useState(''),[build,setBuild]=useState('');
    function command(cmd:object,signal:AbortSignal){return post('operator/workflow',{company,member,app,work,cmd},signal);}
    useEffect(()=>{
        const c=new AbortController();
        void post('operator/workflow',{company,member,app,work,cmd:{type:'load'}},c.signal).then(setLibrary)
            .catch(e=>{if(!c.signal.aborted)setMessage(e.message);});
        return ()=>c.abort();
    },[company,member,work,app,version,setMessage]);
    async function perform(fn:(signal:AbortSignal)=>Promise<void>){
        if(busy)return;
        const c=new AbortController();
        active(c);
        setBusy(true);setMessage('');
        try{await fn(c.signal);}
        catch(e){if(!c.signal.aborted)setMessage(e instanceof Error?e.message:'Check the saved task before continuing.');}
        finally{if(!c.signal.aborted){setBusy(false);setProgress('');reload(n=>n+1);}}
    }
    function run(saved?:Run,tool?:Tool){
        void perform(async signal=>{
            const goalState=saved?.objective??tool?.objective??{target:await labelKey(target),state};
            const available:Library=await command({type:'load'},signal);
            const selected=tool??(!saved?await approvedNavigation(available.tools,goalState,await observe(frame)):undefined);
            const start:Run=saved??(await command({type:'start',task:tool?.name||task,
                objective:goalState,toolId:selected?.id},signal)).run;
            setProgress('Checking the current window…');
            const result=await execute(start,app,{
                bridge:window.nucleasDesktop!.operator!,signal,display:setFrame,tool:selected,
                history:selected?[]:available.runs,
                save:async cmd=>{
                    const {run}=await command(cmd,signal);
                    setProgress(run.trace.length+' steps verified · '+(run.pending?.move.op||'checking goal'));
                    return run;
                },
                propose:async(current,previous)=>(await post('operator',{company,member,allowPaid,task:start.task,previous,controls:abstractControls(current.controls)},signal)).proposal
            });
            setMessage(result.status==='complete'?'Window check passed · '+result.objective.state+'. This verifies local state only.':result.reason||'Paused');
        });
    }
    const change=(cmd:object)=>void perform(async s=>{await command(cmd,s);});
    if(!library)return <button className="ui-button" onClick={()=>reload(n=>n+1)}>Reload checkpoints</button>;
    const open=library.runs.filter(r=>r.status!=='complete');
    const completed=library.runs.find(r=>r.status==='complete'&&!r.toolId&&compile(r)&&!library.tools.some(t=>t.id===r.id));
    return <fieldset disabled={busy} className="space-y-2 text-sm rounded-xl border border-current/20 p-3">
        <strong>Run to a window check</strong>
        {progress&&<p role="status">{progress}</p>}
        {open.map(r=><div className="space-y-1" key={r.id}>
            <p>{r.task} · {r.trace.length} verified · {labels[r.objective.target]||'Target'} {r.objective.state}</p>
            <p>{r.reason||(r.pending?'Interrupted during '+r.pending.move.op+'. Check before continuing.':'Checkpoint saved')}</p>
            <button className="ui-button-primary" onClick={()=>run(r,library.tools.find(t=>t.id===r.toolId))}>{r.pending?'Check again':'Resume'}</button>
            <button className="ui-button" onClick={()=>change({type:'abandon',id:r.id,revision:r.revision})}>End task</button>
        </div>)}
        {!open.length&&<div className="flex flex-wrap gap-2">
            <input list="operator-targets" aria-label="Expected control name" className="ui-input flex-1" maxLength={160} placeholder="Exact control name" value={target} onChange={e=>setTarget(e.target.value)}/>
            <datalist id="operator-targets">{frame.controls.map(c=>c.label&&<option key={c.id} value={c.label}/>)}</datalist>
            <select className="ui-input" aria-label="Expected state" value={state} onChange={e=>setState(e.target.value as Objective['state'])}>{goal.options.map(g=><option key={g}>{g}</option>)}</select>
            <button className="ui-button-primary" disabled={!task.trim()||!target.trim()} onClick={()=>run()}>Start</button>
        </div>}
        <p>Matching approved navigation can be reused for the team in this company and app. Goal text and redacted checkpoints are saved for 30 days. Use only non-sensitive goals. Verify any external result separately.</p>
        {(completed||library.tools.length>0)&&<details><summary>Reusable tools · {library.tools.length}</summary>
            {completed&&<div className="flex flex-wrap items-center gap-2"><span>{completed.task} · {completed.trace.length} verified steps</span>
                <input className="ui-input" placeholder="Team tool name" maxLength={64} value={name} onChange={e=>setName(e.target.value)}/>
                <button className="ui-button" disabled={name.trim().length<3} onClick={()=>change({type:'build',id:completed.id,name})}>Build & test for approval</button></div>}
            {library.tools.map(t=><div key={t.id} className="py-2"><strong>{t.name}</strong> · {t.steps.map(m=>m.op+' '+(labels[m.key]||m.kind)).join(' → ')} · {labels[t.objective.target]||'Target'} {t.objective.state}
                {t.active&&<button className="ui-button" disabled={!!open.length} onClick={()=>run(undefined,t)}>Run tool</button>}
                {library.manager&&<button className="ui-button" onClick={()=>change({type:'publish',id:t.id,active:!t.active})}>{t.active?'Disable':'Approve for team'}</button>}
            </div>)}
        </details>}
        {library.manager&&<details><summary>Missing an operation?</summary>
            <p>Request an Engineering plan with tests. Code changes require review.</p>
            <textarea className="ui-input w-full" placeholder="Describe the missing operation" maxLength={500} value={gap} onChange={e=>setGap(e.target.value)}/>
            {build?<p>{build}</p>:<button className="ui-button" disabled={!gap.trim()||!(open[0]?.task||task).trim()} onClick={()=>void perform(async signal=>{
                const data=await post('jobs/capability-build',{companyId:company,brief:'Desktop operator goal: '+(open[0]?.task||task),missing:[gap.trim(),...(open[0]?[('Observed stop: '+(open[0].reason||'manual intervention')+'. Verified steps: '+open[0].trace.map(t=>t.move.op+' '+t.move.kind).join(', ')).slice(0,500)]:[])]},signal);
                setBuild('Engineering review requested · '+data.title+' · '+data.buildId);
            })}>Request Engineering plan</button>}
        </details>}
    </fieldset>;
}
