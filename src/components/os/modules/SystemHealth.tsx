'use client';
import {useEffect,useState} from 'react';
import {enabled,features,timings,type Feature} from '@/lib/voice/desktopActions';
import {speechMode} from '@/lib/voice/localSpeech';
import WorkReliabilityReport from './WorkReliabilityReport';
import {useWindowManager} from '@/hooks/os/useWindowManager';
import { formatMicros } from '@/lib/utils/format';

async function check<T>(path:string):Promise<T|null>{
    try{const r=await fetch('/api/'+path,{cache:'no-store',signal:AbortSignal.timeout(15000)});return r.ok?await r.json():null;}catch{return null;}
}
async function inspect(){
    const bridge=window.nucleasDesktop;
    const [voice,mic,budget,engine,browser,system]=await Promise.all([
        bridge?.localSpeech?.().catch(()=>null),
        navigator.permissions?.query({name:'microphone' as PermissionName}).then(p=>p.state).catch(()=>undefined),
        check<{usage:{remainingMicros:number;reservedMicros:number};settings:{value:{paused:boolean}}}>('ai/budgets'),
        check<{health:{profileLabel:string;category:string;httpStatus:number;until:string}[]}>('os/ai-engine'),
        check<{available:boolean;message:string}>('os/link-submission'),
        check<{expired:number;connections:{companyId:string;provider:string;status:string}[]}>('ai/budgets/reliability?system=1')
    ]);
    return {mic,voice,budget,engine,browser,system,time:new Date().toLocaleTimeString()};
}
export function DeviceTimings(){
    const [rows,setRows]=useState<ReturnType<typeof timings>>([]);
    useEffect(()=>{const update=()=>setRows(timings());update();window.addEventListener('storage',update);return ()=>window.removeEventListener('storage',update)},[]);
    if(!rows.length)return null;
    return <details className="ui-card p-3 text-sm"><summary className="cursor-pointer">Voice on this device · last {rows.length} measurements</summary>
        <p className="my-2">Up to 30 days. Transcription and command handling are timed separately. Local transcription costs $0 in API fees. Model calls can still incur charges.</p>
        {['local','cloud','command','assistant'].map((key,i)=>{
            const group=rows.filter(r=>r.route===key),ms=group.filter(r=>r.ok).map(r=>r.ms).sort((a,b)=>a-b);
            return group.length?<p key={key}>{['Local speech','Hosted speech','Quick action','Model-assisted action'][i]} · {ms.length}/{group.length} succeeded {ms.length?'· median '+ms[Math.floor(ms.length/2)]+' ms · p95 '+ms[Math.ceil(ms.length*.95)-1]+' ms':''}</p>:null;
        })}
    </details>
}
export default function SystemHealth(){
    const wm=useWindowManager();
    const [data,setData]=useState<Awaited<ReturnType<typeof inspect>>>(),[tick,setTick]=useState(0),[error,setError]=useState('');
    useEffect(()=>{let live=true;void inspect().then(d=>{if(live)setData(d)}).catch(()=>{if(live)setError('Checks unavailable. Try again.')});return ()=>{live=false}},[tick]);
    return <div className="space-y-4 p-4 text-sm">
        <header className="flex justify-between items-center"><h2 className="font-semibold">System health · {data?.time??'Checking…'}</h2><button type="button" className="ui-button" onClick={()=>{setError('');setData(undefined);setTick(n=>n+1)}}>Check now</button></header>
        {error&&<p role="alert">{error}</p>}
        {data&&<>
            <div className="ui-card space-y-2 p-4"><strong>Voice on this device</strong>
            <p>Microphone · {data.mic??'Unknown'} · {data.voice?.ready?'Offline English ready ('+data.voice.model+')':'Local speech unavailable'}</p>
            {window.nucleasDesktop?.localSpeech?<label>Transcription <select className="ui-control" defaultValue={speechMode()} onChange={e=>{try{localStorage.setItem('nucleas.speech',e.target.value)}catch{setError('Could not save voice preferences.')}}}>
                <option value="local">Local only</option><option value="fallback">Local first, upload audio if it fails</option><option value="cloud">Hosted only</option></select></label>:<p>Hosted transcription only on this client.</p>}
            <p>Hosted speech sends audio to the transcription service. Commands may send text to the AI engine.</p></div>
            <DeviceTimings/>
            <div className="ui-card p-4 space-y-2"><strong>AI engine</strong>
            <p>{data.budget?.usage?(data.budget.settings?.value?.paused?'Paused · ':'')+formatMicros(data.budget.usage.remainingMicros)+' available · '+formatMicros(data.budget.usage.reservedMicros)+' reserved':'Budget unavailable'}</p>
            {!data.engine?.health?<p>Provider status unavailable</p>:data.engine.health.length?data.engine.health.map((h,i)=><p key={i}>{h.profileLabel} · {h.category||h.httpStatus||'Unavailable'} · check again {new Date(h.until).toLocaleTimeString()}</p>):<p>No active provider blocks reported</p>}</div>
            <div className="ui-card p-4 space-y-2"><strong>Execution</strong><p>Browser worker · {data.browser?.available?'Ready':data.browser?.message||'Unavailable'}</p>
            <p>Windows control · {window.nucleasDesktop?.operator?'Desktop bridge installed':'Unavailable'}</p>
            {data.system?<><p>{data.system.expired} expired run leases · {data.system.connections.length} company connections need attention</p>
            {data.system.connections.map((c,i)=><button key={i} className="ui-button" onClick={()=>wm.open('company',{payload:{companyId:c.companyId,section:'connections'}})}>{c.provider} · {c.status==='needs_reauth'?'Reconnect':'Inspect'}</button>)}</>:<p>Connection status unavailable</p>}</div>
        </>}
        <WorkReliabilityReport/>
        <details><summary className="cursor-pointer">Commands to try</summary>
            <ul className="mt-2 list-disc space-y-1 pl-5">
                <li>In Analytics, say “Change that to 30 days.” Open a chart and say “Share this with Kelly” to review a direct message.</li>
                <li>In a post editor, try “Make this shorter”, “Remove the second paragraph”, “Undo” or “Restore the original”. Save when ready.</li>
                <li>In Needs you, focus a request and say “Snooze this for three days”.</li>
                <li>In Give work, try “Have Marketing check referral traffic and Content draft a post, then Operations check the costs”. Choose a company with these roles active.</li>
            </ul>
        </details>
        <details><summary className="cursor-pointer">Features on this device</summary>{(Object.keys(features) as Feature[]).map(k=><label key={k} className="block py-1"><input type="checkbox" defaultChecked={enabled(k)} onChange={e=>{try{localStorage.setItem('nucleas.feature.'+k,e.target.checked?'on':'off')}catch{setError('Could not save settings.')}}}/> {features[k]}</label>)}</details>
    </div>
}
