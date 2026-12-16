'use client';
import {useEffect,useRef,useState} from 'react';

type Tool={name:string;description:string;inputSchema:Record<string,unknown>};
type Session={network:string;oauth?:boolean;canChange?:boolean;connected?:boolean;test?:boolean;writes?:boolean;assets?:boolean;tools?:Tool[]};
const label=(s:string)=>s.replace(/^gam_/,'').replaceAll('_',' ');
const pretty=(v:unknown)=>JSON.stringify(v,null,2);
function ResultView({data,plan,summary}:{data:unknown;plan?:string;summary:string}){
    const object=data&&typeof data==='object'?data as Record<string,unknown>:{};
    const detail=<pre className="whitespace-pre-wrap break-all text-xs">{pretty(data)}</pre>;
    if(plan&&Array.isArray(object.diff)&&object.diff.length)return <>
        <p>{String(object.operation)} · {String(object.entity)} · {String(object.resourceName)}</p>
        <table className="w-full table-fixed text-left text-sm">
            <thead><tr><th>Field</th><th>Current</th><th>Proposed</th></tr></thead>
            <tbody>{object.diff.map((row,i)=><tr key={i} className="border-t border-current/20 align-top">
                {[row.field,row.before,row.after].map((value,j)=><td key={j} className="p-2 whitespace-pre-wrap break-words">{value===undefined?'—':typeof value==='string'?value:pretty(value)}</td>)}
            </tr>)}</tbody>
        </table>
        {!!object.warnings&&<pre role="alert" className="whitespace-pre-wrap">{pretty(object.warnings)}</pre>}
        <details><summary>Full plan and expiry</summary>{detail}</details>
    </>;
    if(summary)return <><p className="whitespace-pre-wrap">{summary}</p><details><summary>Source data</summary>{detail}</details></>;
    if(plan||object.changeId||object.report||object.error)return detail;
    const rows=Object.entries(object).flatMap(([key,v])=>v&&typeof v==='object'&&!Array.isArray(v)?
        Object.entries(v).map(([k,x])=>[key+' · '+k,x] as const):[[key,v] as const])
        .filter(([,v])=>['string','number','boolean'].includes(typeof v)).slice(0,12);
    if(!rows.length)return detail;
    return <><dl className="grid gap-3 sm:grid-cols-2">{rows.map(([k,v])=><div key={k}><dt className="text-xs">{k.replace(/([a-z])([A-Z])/g,'$1 $2')}</dt>
        <dd className="font-medium break-words">{String(v)}</dd></div>)}</dl><details><summary>Full result</summary>{detail}</details></>;
}
function ChangeHistory({data,preview}:{data:unknown;preview?:(id:string)=>void}){
    const {changes}=data as {changes:{plan:string;at:string;state:string;items:{id:string;entity:string;operation:string}[]}[]};
    if(!changes.length)return <p>No approved changes for this company connection.</p>;
    return <>{changes.map(row=><div key={row.plan} className="space-y-2 border-t border-current/20 py-2">
        <strong>{row.state}</strong> · {new Date(row.at).toLocaleString()}
        {row.items.map(item=><div key={item.id} className="flex flex-wrap items-center gap-2">
            <span>{item.operation} · {item.entity} · {item.id}</span>
            {preview&&item.entity!=='batch'&&item.operation!=='delete'&&<button className="ui-button" onClick={()=>preview(item.id)}>Preview undo</button>}
        </div>)}
        <small>Plan {row.plan}</small>
    </div>)}</>;
}
async function callGam(company:string,network:string,name:string,args:unknown,changes=false,scope?:object){
    const res=await fetch('/api/os/gam/'+(changes?'changes':'read'),{method:'POST',headers:{'Content-Type':'application/json','X-Nucleas-Gam':'review'},body:JSON.stringify({company,network,name,args,scope})});
    const data=await res.json();
    if(!res.ok)throw Error(data.error||'Unable to read Ad Manager.');
    return data.data;
}
async function googleSession(company:string):Promise<Session>{
    const {network,canChange}=await api(company);
    const tools=await callGam(company,network,'catalog',{});
    return {network,tools,connected:true,oauth:true,canChange};
}
async function api(company:string,body?:object){
    const res=await fetch('/api/os/gam'+(body?'':company?'?company='+company:''),body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({company,...body})}:{cache:'no-store'});
    const data=await res.json();
    if(!res.ok)throw Error(data.error||'Ad Manager unavailable.');
    return data;
}
export default function AdManagerTool({initialCompany='',prompt=''}:{initialCompany?:string;prompt?:string}){
    const [companies,setCompanies]=useState<{id:string;name:string}[]>([]);
    const [company,setCompany]=useState(initialCompany),[session,setSession]=useState<Session>();
    const [question,setQuestion]=useState(''),[name,setName]=useState(''),[fields,setFields]=useState('{}');
    const [error,setError]=useState(''),[busy,setBusy]=useState(''),[summary,setSummary]=useState('');
    const [result,setResult]=useState<{name:string;data:unknown;plan?:string;approval?:string}>(),[assisted,setAssisted]=useState(false);
    const [prefix,setPrefix]=useState(''),[advertiser,setAdvertiser]=useState(''),[unit,setUnit]=useState('');
    const [undo,setUndo]=useState('');
    const bridge=typeof window==='undefined'?undefined:window.nucleasDesktop?.gam;
    const current=useRef(0);
    const tools=session?.tools?.filter(t=>t.name!=='gam_write_apply')||[];
    const selected=tools.find(t=>t.name===name);
    const send=(type:string,more:object={})=>bridge!({company,type,...more});
    const queued=useRef<Promise<unknown>|null>(null);
    useEffect(()=>{
        let live=true;
        if(prompt&&bridge){
            queued.current??=bridge({type:'consume',token:prompt});
            void queued.current.then(q=>{if(live&&typeof q==='string')setQuestion(q);}).catch(()=>{if(live)setError('Please repeat your question.');});
        }
        void api('').then(data=>{
            if(!live)return;
            setCompanies(data.companies);

        }).catch(e=>{if(live)setError(e.message);});
        return ()=>{live=false;};
    },[prompt,bridge]);
    useEffect(()=>{
        const seq=++current.current;
        setSession(undefined);setName('');setFields('{}');setResult(undefined);setSummary('');setError('');setUndo('');setAssisted(false);
        setPrefix('');setAdvertiser('');setUnit('');
        if(company)void googleSession(company)
            .then(data=>{if(data&&seq===current.current)setSession(data as Session);})
            .catch(e=>{if(seq===current.current)setError(e.message);});
        return ()=>{current.current++;};
    },[company,bridge]);
    async function perform(title:string,fn:()=>Promise<void>){
        if(busy)return;
        setBusy(title);setError('');
        try{await fn();}catch(e){setError(e instanceof Error?e.message:'Check the Ad Manager connection.');}
        finally{setBusy('');}
    }
    async function configure(type:string,more?:object){
        const data=await send(type,more);
        if(data){setSession(type==='disconnect'?await googleSession(company):data as Session);setResult(undefined);setSummary('');setName('');setFields('{}');}
    }
    async function toggleChanges(){
        if(!session)return;
        const readOnly=session.tools?.filter(t=>!t.name.startsWith('gam_write_'))??[];
        const extra=session.writes?[]:await callGam(company,session.network,'catalog',{},true);
        setSession({...session,writes:!session.writes,tools:[...readOnly,...extra]});
        setResult(undefined);setSummary('');setName('');setFields('{}');
    }
    const base={network:session?.network,question,tools:tools.map(t=>t.name)};
    async function run(tool:string,args:unknown,query=question){
        if(!args||typeof args!=='object'||Array.isArray(args))throw Error('Enter a JSON object.');
        setResult(undefined);setSummary('');
        const data=(session?.oauth?await callGam(company,session.network,tool,args,tool.startsWith('gam_write_'),
            tool==='gam_write_plan'&&prefix.trim()?{prefix,advertiser,unit}:undefined):await send('call',{name:tool,args})) as {planId?:string;changeId?:string;approval?:string};
        const plan=['gam_write_plan','gam_write_revert'].includes(tool)?data?.planId:undefined;
        const {approval,...visible}=data??{};
        setResult({name:tool,data:approval?visible:data,plan,approval});
        if(data?.changeId)setUndo(data.changeId);
        if(assisted&&query.trim()&&!tool.startsWith('gam_write_')){
            setBusy('Summarizing network data…');
            setSummary((await api(company,{...base,question:query,evidence:pretty(data).slice(0,16000)})).summary);
        }
    }
    useEffect(()=>{
        if(!session?.connected||busy)return;
        const receive=(e:Event)=>{
            const text=(e as CustomEvent).detail;
            if(typeof text!=='string'||!document.hasFocus()||!document.querySelector('[data-gam-question]')?.getClientRects().length)return;
            if(companies.some(c=>c.id!==company&&text.toLowerCase().includes(c.name.toLowerCase())))return;
            e.preventDefault();setQuestion(text);
            void perform('Choosing a tool…',()=>ask(text));
        };
        window.addEventListener('nucleas:gam-question',receive);
        return ()=>window.removeEventListener('nucleas:gam-question',receive);
    });
    async function ask(query=question){
        setSummary('');setResult(undefined);
        const choice=await api(company,{...base,question:query});
        const found=tools.find(t=>t.name===choice.tool);
        if(!found)throw Error('Choose an available tool.');
        setName(found.name);setFields('{}');
        const {args}=await api(company,{...base,question:query,tool:found.name,schema:pretty(found.inputSchema).slice(0,20000)});
        setFields(pretty(args));
        if(session?.oauth||!found.name.startsWith('gam_write_'))await run(found.name,args,query);
    }

    return <div className="space-y-4 text-sm">
        <p>Say “Ad Manager, why is line item 123 behind?” or type a question. Only the question and tool schema go to the model unless you enable summaries.</p>
        <fieldset disabled={!!busy} className="space-y-4">
            <select className="ui-input" aria-label="Company" value={company} onChange={e=>{setQuestion('');setCompany(e.target.value);}}>
                <option value="">Select company</option>{companies.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
            {session&&<p>Network {session.network} · Network-wide access includes other sites on this network.</p>}
            {company&&!session&&!error&&<p role="status">Loading the company’s Google connection…</p>}
            {session?.connected&&<>
                <div className="flex items-center gap-3"><strong>{session.oauth?'Company Google connection':session.test?'Test':'Production'} · {session.writes?'Review before applying':'Read only'}</strong>
                    {!session.oauth&&<button className="ui-button" onClick={()=>void perform('Disconnecting…',()=>configure('disconnect'))}>Return to company connection</button>}</div>
                <form className="flex flex-wrap gap-2" onSubmit={e=>{e.preventDefault();void perform('Choosing a tool…',ask);}}>
                    <input className="ui-input flex-1" data-gam-question aria-label="Ad Manager question" placeholder="Why isn't line item 123 delivering?" maxLength={1200} value={question} onChange={e=>setQuestion(e.target.value)}/>
                    <button className="ui-button-primary" disabled={!question.trim()}>Ask Ad Manager</button>
                </form>
                <label className="block"><input type="checkbox" checked={assisted} onChange={e=>setAssisted(e.target.checked)}/> Share up to 16,000 characters of read results with the free model for a summary</label>
                <details open={!!name&&!result} className="space-y-2">
                    <summary>Tools & inputs</summary>
                    <select className="ui-input max-w-full" aria-label="Ad Manager tool" value={name} onChange={e=>{setName(e.target.value);setFields('{}');setResult(undefined);setSummary('');}}>
                        <option value="">Choose tool</option>{tools.map(t=><option key={t.name} value={t.name}>{label(t.name)}</option>)}
                    </select>
                    {selected&&<>
                        <details><summary>Required fields and examples</summary><p>{selected.description}</p><pre className="whitespace-pre-wrap break-all">{pretty(selected.inputSchema)}</pre></details>
                        <textarea aria-label="Tool arguments" className="ui-input w-full font-mono" rows={5} value={fields} onChange={e=>{setFields(e.target.value);setResult(undefined);setSummary('');}}/>
                        <button className="ui-button-primary" onClick={()=>void perform('Inspecting Ad Manager…',()=>run(name,JSON.parse(fields)))}>{name==='gam_write_plan'||name==='gam_write_revert'?'Preview changes':'Run '+label(name)}</button>
                    </>}
                </details>
                {result&&<section className="space-y-3 rounded-xl border border-current/20 p-4">
                    <strong>{result.plan?'Proposed changes · nothing applied':label(result.name)}</strong>
                    {result.name==='gam_write_log'&&session.oauth?<ChangeHistory data={result.data} preview={session.writes?
                        id=>void perform('Checking rollback…',()=>run('gam_write_revert',{change_id:id})):undefined}/>:<ResultView {...result} summary={summary}/>}
                    {result.plan&&session.oauth&&result.approval&&<>
                        <p>Review every field and warning. Google will receive these changes immediately. Some actions cannot be undone.</p>
                        <button className="ui-button-primary" onClick={()=>void perform('Applying and verifying…',()=>run('gam_write_apply',{plan_id:result.plan,approval:result.approval,confirmed:true}))}>Approve &amp; apply to {session.network}</button>
                        <button className="ui-button" onClick={()=>setResult(undefined)}>Cancel</button>
                    </>}
                    {result.plan&&!session.oauth&&<button className="ui-button-primary" onClick={()=>void perform('Waiting for native confirmation…',()=>run('gam_write_apply',{plan_id:result.plan}))}>Review in Windows & apply</button>}
                </section>}
                {session.oauth?<details className="space-y-3"><summary>Change permissions &amp; history</summary>
                    {session.canChange?<div className="space-y-2">
                        <p>Production changes require an object name prefix and advertiser ID. Include an ad unit for targeting changes. Test networks can leave these blank.</p>
                        <div className="flex flex-wrap gap-2">
                            {[['Name prefix',prefix,setPrefix],['Advertiser ID',advertiser,setAdvertiser],['Ad unit ID',unit,setUnit]].map(([title,value,set])=><input key={String(title)} className="ui-input" placeholder={String(title)} aria-label={String(title)} value={String(value)} onChange={e=>{setResult(undefined);(set as (s:string)=>void)(e.target.value);}}/>)}
                        </div>
                        <button className="ui-button-primary" onClick={()=>void perform('Updating tools…',toggleChanges)}>{session.writes?'Return to read only':'Enable reviewed changes'}</button>
                        <button className="ui-button" onClick={()=>void perform('Checking history…',()=>run('gam_write_log',{}))}>Change history</button>
                        {session.writes&&<div className="flex gap-2">
                            <input aria-label="Change ID" className="ui-input" placeholder="Change ID" value={undo} onChange={e=>setUndo(e.target.value)}/>
                            <button className="ui-button" disabled={!undo.trim()} onClick={()=>void perform('Checking rollback…',()=>run('gam_write_revert',{change_id:undo.trim()}))}>Preview undo</button>
                        </div>}
                    </div>:<p>Organization administrators can enable reviewed Google changes.</p>}
                    {bridge&&<button className="ui-button" onClick={()=>void perform('Checking network…',()=>configure('connect'))}>Use a local service account instead</button>}
                </details>:<details className="space-y-2"><summary>Change permissions & history</summary>
                    {session.writes?<div className="flex flex-wrap gap-2">
                        <button className="ui-button" onClick={()=>void perform('Disabling…',()=>configure('writes',{mode:null}))}>Turn off writes</button>
                        <button className="ui-button" onClick={()=>void perform('Selecting…',()=>configure('assets'))}>{session.assets?'Change':'Choose'} creative folder</button>
                        <button className="ui-button" onClick={()=>void perform('Checking history…',()=>run('gam_write_log',{verify_audit:true}))}>View write log</button>
                        <input aria-label="Change ID" className="ui-input" placeholder="Change ID" value={undo} onChange={e=>setUndo(e.target.value)}/>
                        <button className="ui-button" disabled={!undo.trim()} onClick={()=>void perform('Checking rollback…',()=>run('gam_write_revert',{change_id:undo.trim()}))}>Preview undo</button>
                    </div>:<>
                        <p>Changes require a service account with write access. Plans, changes and audit records stay on this PC. Some changes cannot be undone.</p>
                        {!session.test&&<div className="flex flex-wrap gap-2">{[['Name prefix',prefix,setPrefix],['Advertiser ID',advertiser,setAdvertiser],['Ad unit ID',unit,setUnit]].map(([title,value,set])=><input key={String(title)} className="ui-input" placeholder={String(title)} aria-label={String(title)} value={String(value)} onChange={e=>(set as (s:string)=>void)(e.target.value)}/>)}</div>}
                        <button className="ui-button" onClick={()=>void perform('Reviewing scope…',()=>configure('writes',{mode:session.test?{type:'test'}:{type:'production',prefix,advertiser,unit}}))}>Enable reviewed changes</button>
                    </>}
                </details>}
            </>}
        </fieldset>
        {busy&&<p role="status">{busy}</p>}{error&&<p role="alert">{error}</p>}
    </div>;
}
