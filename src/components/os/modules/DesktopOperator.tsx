'use client';
import OperatorWorkflow from './OperatorWorkflow';
import {useEffect,useRef,useState} from 'react';
import {abstractControls,type DesktopFrame,type DesktopRequest} from '@/lib/operator/desktop';

type Option={id:string;name:string};
type Suggestion={index:number;action:string};
export default function DesktopOperator({initialCompany,initialRole,initialMember,initialGoal,work}:{work?:string;initialCompany?:string;initialRole?:string;initialMember?:string;initialGoal?:string}){
    const [companies,setCompanies]=useState<Option[]>([]),[members,setMembers]=useState<Option[]>([]);
    const [company,setCompany]=useState(initialCompany||''),[member,setMember]=useState('');
    const [task,setTask]=useState(initialGoal||''),[frame,setFrame]=useState<DesktopFrame>(),[busy,setBusy]=useState(false);
    const [suggestion,setSuggestion]=useState<Suggestion>(),[message,setMessage]=useState(''),[filter,setFilter]=useState('');
    const [steps,setSteps]=useState<string[]>([]);
    const [canEscalate,setCanEscalate]=useState(false),[allowPaid,setAllowPaid]=useState(false);
    const [vision,setVision]=useState(false);
    const active=useRef<AbortController|null>(null);
    useEffect(()=>{
        const controller=new AbortController();
        void fetch('/api/os/operator'+(company?'?company='+company:''),{signal:controller.signal}).then(r=>r.json()).then(data=>{
            if(controller.signal.aborted)return;
            if(data.error)throw Error(data.error);
            if(data.companies)setCompanies(data.companies);
            if(data.members){setCanEscalate(!!data.canEscalate);setVision(!!data.vision);setMembers(data.members);const selected=data.members.find((m:Option&{role:string;primary:boolean})=>
                initialMember&&company===initialCompany?m.id===initialMember:initialRole?m.role===initialRole&&m.primary:true);
                setMember(selected?.id||'');}
        }).catch(()=>{if(!controller.signal.aborted)setMessage('Employee selection unavailable. You can still use the local controls.');});
        return ()=>controller.abort();
    },[company,initialCompany,initialRole,initialMember]);
    useEffect(()=>{
        if(initialCompany)void fetch('/api/os/operator').then(r=>r.json()).then(d=>setCompanies(d.companies||[])).catch(()=>{});
        function stop(){active.current?.abort();void window.nucleasDesktop?.operator?.({mode:'stop'}).catch(()=>{});}
        const escape=(e:KeyboardEvent)=>{if(e.key==='Escape'){stop();setBusy(false);setFrame(undefined);setSuggestion(undefined);setSteps([]);}};
        window.addEventListener('keydown',escape);
        return ()=>{window.removeEventListener('keydown',escape);stop();};
    },[initialCompany]);
    async function request(input:DesktopRequest|'suggest'|'run'|'visual'){
        active.current?.abort();
        const controller=new AbortController();active.current=controller;
        setBusy(true);setMessage('');setSuggestion(undefined);
        try{
            if(typeof input==='object'&&input.mode==='manual'){
                const bridge=window.nucleasDesktop!.operator!;
                const result=await bridge({mode:'manual'});
                if(controller.signal.aborted)return;
                const next=await bridge({mode:'inspect'}).catch(()=>undefined);
                if(!controller.signal.aborted){
                    setFrame(next);
                    setMessage(result?.dispatched?'Gesture sent. Check the application for the result.':'Cancelled.');
                }
                return;
            }
            if(input==='visual'){
                if(!frame||!vision)return;
                const bridge=window.nucleasDesktop!.operator!;
                const preview=await bridge({mode:'preview'});
                if(controller.signal.aborted||!preview?.image)return;
                setMessage('Inspecting the approved image…');
                const response=await fetch('/api/os/operator',{method:'POST',headers:{'Content-Type':'application/json'},signal:controller.signal,
                    body:JSON.stringify({company,member,task,previous:[],controls:[],snapshot:preview.image})});
                const data=await response.json();
                if(controller.signal.aborted)return;
                if(data.error)throw Error(data.error);
                if(!data.gesture){setMessage('No gesture proposed. Check the application or clarify the goal.');return;}
                setMessage('Review the target in the Windows preview.');
                const result=await bridge({...data.gesture,mode:'point'});
                if(controller.signal.aborted)return;
                setMessage(result?.dispatched?'Gesture sent. Verify the result in the application.':'Cancelled.');
                const next=await bridge({mode:'inspect'}).catch(()=>undefined);
                if(!controller.signal.aborted){
                    setFrame(next);
                    if(!next)setMessage('Check the application before continuing. Select its current window again.');
                }
                return;
            }
            if(input==='run'||input==='suggest'){
                if(!frame)return;
                let current=frame;
                const visited=new Set([current.layout]);
                const prior=steps.slice(-6);
                if(input==='run'){
                    const consent=await window.nucleasDesktop!.operator!({mode:'navigate'});
                    if(!consent||consent.cancelled||controller.signal.aborted)return;
                }
                for(let turn=0;turn<3;turn++){
                const response=await fetch('/api/os/operator',{method:'POST',headers:{'Content-Type':'application/json'},signal:controller.signal,
                    body:JSON.stringify({company,member,task,allowPaid,previous:prior.slice(-6),controls:abstractControls(current.controls)})});
                const data=await response.json();
                if(controller.signal.aborted)return;
                if(data.error)throw Error(data.error);
                if(input==='run'&&data.proposal&&['up','down','expand'].includes(data.proposal.action)){
                    const {index,action}=data.proposal;
                    const next=await window.nucleasDesktop!.operator!({mode:'act',navigate:true,layout:current.layout,id:current.controls[index].id,action});
                    if(!next||controller.signal.aborted)return;
                    prior.push(index+' '+action);
                    setSteps([...prior]);setFrame(next);current=next;
                    if(!next.changed||visited.has(next.layout)){setMessage('Navigation returned to a previous screen. Check the application before continuing.');return;}
                    visited.add(next.layout);
                    if(!next.controls.length||turn===2){setMessage('Navigation finished. Review the current window.');return;}
                    continue;
                }
                setSuggestion(data.proposal||undefined);setFilter('');
                setMessage(data.proposal?'Review the highlighted action.':'No safe suggestion. Check the result or choose a control.');
                return;
                }
            }else{
                const result=await window.nucleasDesktop!.operator!(input);
                if(controller.signal.aborted)return;
                if(result?.cancelled){setMessage('Cancelled. No action taken.');return;}
                if(input.mode==='act'&&frame)setSteps(s=>[...s,frame.controls.findIndex(c=>c.id===input.id)+' '+input.action]);
                if(input.mode==='pick'||input.mode==='stop'){setAllowPaid(false);setSteps([]);}
                setFrame(result?.layout?result:undefined);setFilter('');
                if(result?.changed!==undefined)setMessage(result.changed?'The controls changed. Check the result.':'No visible change. Check the application before continuing.');
            }
        }catch(error){if(!controller.signal.aborted)setMessage(error instanceof Error?error.message:'Refresh the selected window.');}
        finally{if(!controller.signal.aborted)setBusy(false);}
    }
    if(typeof window==='undefined'||!window.nucleasDesktop?.operator)return <p>Use an updated Windows launcher to select a desktop window.</p>;
    return <div className="space-y-4">
        {window.nucleasDesktop?.gam&&<button className="ui-button" onClick={()=>window.nucleasDesktop?.openModule('tools',{tool:'gam',...(company?{companyId:company}:{})})}>Use Google Ad Manager directly</button>}
        <p className="text-sm">Choose one visible app. Control suggestions use a redacted map. Visual suggestions share one image only after you approve the preview. You approve navigation separately from editing or pressing buttons.</p>
        <div className="flex flex-wrap items-center gap-2">
            {!frame&&<button className="ui-button-primary" disabled={busy} onClick={()=>void request({mode:'pick'})}>Choose window</button>}
            {frame&&<><strong>{frame.name}</strong><button type="button" className="ui-button" disabled={busy} onClick={()=>void request({mode:'manual'})}>Point in window</button><button className="ui-button" disabled={busy} onClick={()=>void request({mode:'inspect'})}>Refresh</button></>}
            {(frame||busy)&&<button className="ui-button" onClick={()=>void request({mode:'stop'})}>Stop · Esc</button>}
        </div>
        {!!steps.length&&frame&&<details className="text-sm"><summary className="cursor-pointer">Recent actions · {steps.length}</summary>
            <ol>{steps.map((step,i)=>{const [index,action]=step.split(' ');return <li key={i}>{i+1}. {action} · control {Number(index)+1}</li>;})}</ol>
        </details>}
        {message&&<p role="status">{message}</p>}
        {frame&&<>
            <fieldset className="flex flex-wrap gap-2" disabled={busy}>
                <select disabled={!!initialGoal} className="ui-input" aria-label="Company" value={company} onChange={e=>{setAllowPaid(false);setCanEscalate(false);setVision(false);setCompany(e.target.value);setMember('');setTask('');setMembers([]);setSuggestion(undefined);setSteps([]);}}>
                    <option value="">Local controls only</option>{companies.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
                {company&&<select disabled={!!initialGoal} aria-label="Employee" className="ui-input" value={member} onChange={e=>{setAllowPaid(false);setMember(e.target.value);setSuggestion(undefined);setSteps([]);}}>
                    {!member&&<option value="">Choose an active employee</option>}{members.map(m=><option key={m.id} value={m.id}>{m.name}</option>)}
                </select>}
                {member&&<><input className="ui-input flex-1" aria-label="Goal" value={task} maxLength={500} onChange={e=>{setTask(e.target.value);setSuggestion(undefined);setSteps([]);}} placeholder="What are you trying to do?"/>
                <button className="ui-button-primary" disabled={!task.trim()||!frame.controls.length} onClick={()=>void request('suggest')}>Suggest next step</button>
                <button className="ui-button" disabled={!task.trim()||!frame.controls.length} onClick={()=>void request('run')}>Navigate · up to 3 steps</button>
                {vision?<button type="button" className="ui-button" disabled={!task.trim()} onClick={()=>void request('visual')}>Preview visual action</button>:<small>Visual actions need an approved vision profile.</small>}
                {canEscalate&&<label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={allowPaid} onChange={e=>setAllowPaid(e.target.checked)}/>Allow one paid Medium attempt per decision if free models fail · redacted controls only</label>}
                <small>Leave private details out of the goal. Each visual action asks before sharing the image and again before acting.</small></>}
            </fieldset>
            {member&&company&&(frame.app?<OperatorWorkflow key={[company,member,work,frame.app].join('/')} {...{company,member,work,frame,task,allowPaid,busy,active:(c:AbortController)=>{active.current=c},setFrame,setBusy,setMessage}}/>:<small>Update the desktop app for resumable tasks.</small>)}
            <input className="ui-input w-full" aria-label="Find control" placeholder="Find a control…" value={filter} onChange={e=>setFilter(e.target.value)}/>
            {!frame.controls.length&&<p>No accessible controls found. Try a visual action or refresh after opening another panel.</p>}
            {frame.controls.map((c,index)=>({c,index})).filter(({c})=>(c.label+' '+c.kind).toLowerCase().includes(filter.toLowerCase()))
                .sort((a,b)=>Number(b.index===suggestion?.index)-Number(a.index===suggestion?.index)).map(({c,index})=>
                <form key={frame.layout+c.id} className="flex flex-wrap items-center gap-2 border-b border-border pb-2" onSubmit={e=>e.preventDefault()}>
                    <span className="flex-1">{c.label||c.kind} <small>{c.kind} · {index+1}</small></span>
                    {(c.ops.includes('fill')||c.ops.includes('replace'))&&<input name="entry" maxLength={500} className="ui-input" autoComplete="off" aria-label="Local text" placeholder={c.ops.includes('replace')?'Replace entire field':'Text to enter'}/>}
                    {c.ops.map(action=><button type="button" key={action} disabled={busy} className={suggestion?.index===index&&suggestion.action===action?'ui-button-primary':'ui-button'}
                        onClick={e=>void request({mode:'act',id:c.id,layout:frame.layout,action,value:String(new FormData(e.currentTarget.form!).get('entry')||'')})}>{action==='invoke'?'Press':action}</button>)}
                </form>)}
        </>}
    </div>;
}
