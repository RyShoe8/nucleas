'use client';
import ErrorMessage from '@/components/os/errors/ErrorMessage';
import {createPortal} from 'react-dom';
import {useCallback,useEffect,useRef,useState} from 'react';
import LiveBrowser from './LiveBrowser';
import OperatorNote from './OperatorNote';
import {browserKey,browserTextChunks,createBrowserInputQueue,type BrowserCommand,type BrowserInput} from '@/lib/submissions/browserInputQueue';
type Frame={mimeType?:'image/png'|'image/jpeg';image:string;width:number;height:number;title:string;expiresAt:string};
/** Read-only while automation owns the page. Takeover is granted between worker decisions. */
export function SubmissionMonitor({opportunityId,onControlRequested,onFinished}:{opportunityId:string;onControlRequested:()=>void;onFinished?:()=>void}) {
    const [watch,setWatch]=useState(false),[image,setImage]=useState(''),[requested,setRequested]=useState(false),[message,setMessage]=useState('');
    const finished=useRef(onFinished);
    useEffect(()=>{finished.current=onFinished;},[onFinished]);
    useEffect(()=>{
        if(!watch)return;
        const controller=new AbortController();
        let timer:ReturnType<typeof setTimeout>;
        async function poll(){
            try {
                if(document.visibilityState==='visible'){
                    const response=await fetch('/api/os/link-submission/handoff',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({opportunityId,action:'observe'}),signal:controller.signal});
                    if(!response.ok)throw Error();
                    const data=await response.json();
                    if(controller.signal.aborted)return;
                    // The attempt ended (often at a CAPTCHA): reload the card so it shows the next step instead of waiting forever.
                    if(data.finished){setImage('');setMessage('The bot stopped. Loading the next step…');finished.current?.();return;}
                    setImage(data.image||'');setMessage(data.ready?'':'Starting the browser. The preview appears once the site loads.');
                }
            } catch {if(!controller.signal.aborted){setImage('');setMessage('Preview temporarily unavailable.');}}
            if(!controller.signal.aborted)timer=setTimeout(()=>void poll(),2000);
        }
        void poll();
        return ()=>{controller.abort();clearTimeout(timer);};
    },[watch,opportunityId]);
    async function takeControl(){
        setRequested(true);
        try {
            const response=await fetch('/api/os/link-submission/handoff',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({opportunityId,action:'take_control'})});
            if(!response.ok||!(await response.json()).requested)throw Error();
            onControlRequested();
        } catch {setRequested(false);setMessage('Control is unavailable. Refresh the work to see its latest state.');}
    }
    return <section className="space-y-2">
        <p role="status">{requested?'Control requested. Waiting for the current action to finish.':'Nucleas is working'}</p>
        <button className="ui-button" onClick={()=>setWatch(v=>!v)}>{watch?'Hide browser preview':'Watch browser'}</button>
        {watch&&<><button className="ui-button-primary" disabled={requested||!image} onClick={()=>void takeControl()}>Take control</button>{message&&<p role="status">{message}</p>}
        {image&&<img alt="Read-only preview of the submission in progress" className="max-w-full rounded-lg" src={`data:image/jpeg;base64,${image}`}/>}</>}
    </section>;
}
export default function SubmissionBrowser({opportunityId,humanStep,report,alerts,handoffCount,openOnHandoff=false,onChange}:{opportunityId:string;humanStep:string;report?:import('@/lib/submissions/publicForm').HandoffFieldReport;alerts?:string[];handoffCount?:number;openOnHandoff?:boolean;onChange:()=>void}){
    const [open,setOpen]=useState(false),[frame,setFrame]=useState<Frame>(),[error,setError]=useState(''),[busy,setBusy]=useState(false),[text,setText]=useState(''),[actualSize,setActualSize]=useState(true),[expanded,setExpanded]=useState(false),[finishing,setFinishing]=useState(false),[live,setLive]=useState(openOnHandoff),[notice,setNotice]=useState('');
    const correction=useRef('');
    useEffect(()=>{correction.current='';},[opportunityId,handoffCount]);
    const [dictating,setDictating]=useState(false);
    const changed=useRef(onChange),terminalPending=useRef(false);
    const dragStart=useRef<{x:number;y:number;clientX:number;clientY:number}|null>(null);
    const visible=useRef(false),lastInteraction=useRef(0),viewport=useRef<HTMLDivElement>(null);
    useEffect(()=>{changed.current=onChange;},[onChange]);
    const createConnection=useCallback(()=>{
        const controller=new AbortController();
        const queue=createBrowserInputQueue(async({action,input})=>{
            try{
                const response=await fetch('/api/os/link-submission/handoff',{method:'POST',headers:{'Content-Type':'application/json'},signal:controller.signal,body:JSON.stringify({opportunityId,action,...(action==='resume'&&correction.current.trim()?{correction:correction.current.trim()}:{}),...(input?{input}:{})})});
                const data=await response.json();if(!response.ok)throw Error(data.error||'Browser unavailable.');
                if(controller.signal.aborted)return;
                setError('');
                if(action==='resume'||action==='close'){setOpen(false);setExpanded(false);setFrame(undefined);changed.current();window.dispatchEvent(new Event('nucleas:jobs-changed'));}
                else if(visible.current){
                    // Decode offscreen before swapping; keep the focused page in place.
                    const image=new Image();image.src=`data:${data.mimeType==='image/png'?'image/png':'image/jpeg'};base64,${data.image}`;
                    await image.decode();
                    if(!controller.signal.aborted&&visible.current){setFrame(data);setOpen(true);}
                }
            }catch(e){
                if(!controller.signal.aborted)setError(`${e instanceof Error?e.message:'Could not reach the browser.'} Queued input was stopped. Refresh the browser to check what arrived before typing again.`);
                throw e;
            }
        },setBusy);
        return {queue,controller};
    },[opportunityId]);
    const connection=useRef<ReturnType<typeof createConnection>|null>(null);
    useEffect(()=>{const current=createConnection();connection.current=current;terminalPending.current=false;setFinishing(false);visible.current=false;setOpen(false);setFrame(undefined);setBusy(false);setText('');setError('');return()=>{visible.current=false;current.queue.dispose();current.controller.abort();if(connection.current===current)connection.current=null;};},[createConnection]);
    const send=useCallback((action:BrowserCommand['action'],input?:BrowserInput)=>{
        if(terminalPending.current)return Promise.resolve(false);
        if(action==='input')lastInteraction.current=Date.now();
        const current=connection.current;
        if(!current)return Promise.resolve(false);
        if(action==='resume'||action==='close'){
            terminalPending.current=true;setFinishing(true);
            // Queue behind already-entered input, but reject further input and polls.
            return current.queue.enqueue({action,input}).finally(()=>{
                if(connection.current===current){terminalPending.current=false;setFinishing(false);}
            });
        }
        return current.queue.enqueue({action,input});
    },[]);
    const typeText=useCallback(async(value:string)=>{
        if(value.length>20000){setError('Paste up to 20,000 characters at a time. Nothing was sent.');return false;}
        // Enqueue synchronously so a subsequent click cannot jump ahead of pasted text.
        return (await Promise.all(browserTextChunks(value).map(text=>send('input',{type:'text',text})))).every(Boolean);
    },[send]);
    useEffect(()=>{
        if(!open||error||finishing)return;let stopped=false,timer:ReturnType<typeof setTimeout>;
        const tick=async()=>{if(document.visibilityState==='visible')await send('frame');if(!stopped)timer=setTimeout(()=>void tick(),Date.now()-lastInteraction.current<15000?900:2500);};
        timer=setTimeout(()=>void tick(),900);return()=>{stopped=true;clearTimeout(timer);};
    },[open,error,finishing,send]);
    useEffect(()=>{
        const element=viewport.current;if(!open||!element)return;
        const wheel=(event:WheelEvent)=>{event.preventDefault();event.stopPropagation();const deltaY=Math.max(-2000,Math.min(2000,event.deltaY*(event.deltaMode===1?16:event.deltaMode===2?frame?.height??900:1)));const image=element.querySelector('img');const r=image?.getBoundingClientRect();if(deltaY&&r&&frame)void send('input',{type:'scroll',deltaY,x:Math.max(0,Math.min(frame.width-1,(event.clientX-r.left)*frame.width/r.width)),y:Math.max(0,Math.min(frame.height-1,(event.clientY-r.top)*frame.height/r.height))});};
        element.addEventListener('wheel',wheel,{passive:false});return()=>element.removeEventListener('wheel',wheel);
    },[open,frame,send,expanded]);
    useEffect(()=>{
        if(!expanded)return;
        const exit=(event:KeyboardEvent)=>{if(event.key==='Escape'){event.preventDefault();setExpanded(false);}};
        window.addEventListener('keydown',exit);return()=>window.removeEventListener('keydown',exit);
    },[expanded]);
    const browser = <section className={`submission-browser space-y-3 ${expanded?'fixed inset-3 z-[2147483000] flex flex-col overflow-hidden rounded-xl border border-border bg-background p-4 shadow-2xl':''}`} aria-label="Retained submission browser">
        {report&&<div className="space-y-1 rounded-lg border border-border p-3 text-sm">
            <p>{report.filled.length} fields filled and verified · {report.preserved.length} existing entries kept</p>
            {report.detail&&<p>{report.detail}</p>}
            {report.remaining.length>0&&<ul>{report.remaining.map((f,i)=><li key={i}><strong>{f.label}</strong> — {f.reason}</li>)}</ul>}
            {(report.filled.length+report.preserved.length)>0&&<details><summary>Field details</summary>{[...report.filled,...report.preserved].join(', ')}</details>}
        </div>}
        {(handoffCount??0)>1&&<p role="status">Returned for your input again · handoff {handoffCount}</p>}
        {alerts?.map((alert,i)=><p key={i} className="text-sm">Site message · {alert}</p>)}
        <ol className="space-y-3">
            <li className="flex gap-3"><span aria-hidden="true" className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-border text-xs font-semibold">1</span><div className="min-w-0 flex-1 space-y-2"><p className="text-sm font-medium">Take over the browser</p><p className="text-xs text-text-secondary">You have control of the same browser Nucleas was using.</p><button className={open||live?'ui-button':'ui-button-primary'} disabled={finishing} onClick={()=>{setNotice('');if(!open&&!live){setLive(true);return;}visible.current=true;lastInteraction.current=Date.now();void send('frame');}}>{live?'Live browser open':open?'Refresh browser':'Take over browser'}</button></div></li>
            <li className="flex gap-3"><span aria-hidden="true" className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-border text-xs font-semibold">2</span><div className="min-w-0 flex-1"><p className="text-sm font-medium">{humanStep}</p><p className="text-xs text-text-secondary">Optional fields can stay blank. Complete only the required fields or checks the site flags.</p></div></li>
            <li className="flex gap-3"><span aria-hidden="true" className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-border text-xs font-semibold">3</span><div className="min-w-0 flex-1 space-y-2"><p className="text-sm font-medium">Hand it back</p><p className="text-xs text-text-secondary">Nucleas will inspect this page and continue with your entries.</p><OperatorNote key={opportunityId+":"+handoffCount} disabled={finishing} busy={setDictating} change={text=>{correction.current=text;}}/><button className={open||live?'ui-button-primary':'ui-button'} disabled={finishing||dictating} onClick={()=>{setLive(false);void send('resume');}}>Continue automation</button></div></li>
        </ol>
        <div className="flex flex-wrap items-center gap-2 text-xs text-text-secondary">{(open||live)&&<><button className="ui-button" aria-pressed={expanded} onClick={()=>setExpanded(value=>!value)}>{expanded?'Exit expanded view':'Expand browser'}</button><button className="ui-button" onClick={()=>{visible.current=false;setLive(false);setOpen(false);setExpanded(false);}}>Hide browser</button></>}<button type="button" className="underline disabled:opacity-50" disabled={finishing} onClick={()=>{setLive(false);void send('close');}}>Close session without submitting</button><span>Actions affect the real site. The session closes after 15 idle minutes.</span></div>
        {notice&&<p role="status" className="text-xs text-amber-300">{notice}</p>}
        {live&&!finishing&&<LiveBrowser opportunityId={opportunityId} expanded={expanded} startAtActualSize={/captcha|security challenge|verify you are human/i.test(humanStep)} onFallback={reason=>{setLive(false);setNotice(reason);visible.current=true;lastInteraction.current=Date.now();void send('frame');}} onEnded={()=>{setLive(false);setExpanded(false);changed.current();window.dispatchEvent(new Event('nucleas:jobs-changed'));}}/>}
        {error&&<ErrorMessage className="text-sm text-red-400">{error}</ErrorMessage>}
        {!live&&open&&frame&&<><p className="flex items-center gap-2 text-sm font-medium"><span aria-hidden="true" className={`h-2 w-2 shrink-0 rounded-full transition-colors ${busy?'bg-primary':'bg-text-secondary/40'}`}/>{frame.title}<button className="ui-button ml-auto shrink-0" aria-pressed={actualSize} onClick={()=>setActualSize(value=>!value)}>{actualSize?'Fit to window':'Actual size'}</button></p><div ref={viewport} className={`overflow-auto rounded-lg border border-border bg-white ${expanded?'flex-1 min-h-0':'max-h-[70vh]'}`}>
            {/* Frames and typed text are transient; never stored or sent to a model. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img alt="Interactive retained directory page" src={`data:${frame.mimeType==='image/png'?'image/png':'image/jpeg'};base64,${frame.image}`} tabIndex={0} draggable={false} style={{width:actualSize?frame.width:'100%',maxWidth:actualSize?'none':frame.width,height:'auto'}} className="block mx-auto cursor-text focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
                onPointerDown={e=>{if(e.button!==0||finishing)return;e.preventDefault();e.currentTarget.focus({preventScroll:true});e.currentTarget.setPointerCapture(e.pointerId);const r=e.currentTarget.getBoundingClientRect();dragStart.current={x:(e.clientX-r.left)*frame.width/r.width,y:(e.clientY-r.top)*frame.height/r.height,clientX:e.clientX,clientY:e.clientY};}}
                onPointerUp={e=>{const start=dragStart.current;dragStart.current=null;if(!start)return;const r=e.currentTarget.getBoundingClientRect();const toX=Math.max(0,Math.min(frame.width-1,(e.clientX-r.left)*frame.width/r.width)),toY=Math.max(0,Math.min(frame.height-1,(e.clientY-r.top)*frame.height/r.height));void send('input',Math.hypot(e.clientX-start.clientX,e.clientY-start.clientY)>4?{type:'drag',x:start.x,y:start.y,toX,toY}:{type:'click',x:start.x,y:start.y});}}
                onPointerCancel={()=>{dragStart.current=null;}}
                onKeyDown={e=>{const input=browserKey({...e,isComposing:e.nativeEvent.isComposing});if(input){e.preventDefault();e.stopPropagation();void send('input',input);}}}
                onPaste={e=>{e.preventDefault();e.stopPropagation();void typeText(e.clipboardData.getData('text/plain'));}}
            />
        </div><div className="flex flex-wrap gap-2"><input type="password" autoComplete="off" aria-label="Text to type into focused browser field" placeholder="Or enter text here, then click Type" className="ui-control min-w-0 flex-1" value={text} onChange={e=>setText(e.target.value)} /><button className="ui-button" disabled={finishing||!text} onClick={()=>{const value=text;void typeText(value).then(ok=>{if(ok)setText(current=>current===value?'':current);});}}>Type</button>{(['Tab','Enter','Backspace'] as const).map(key=><button key={key} className="ui-button" disabled={finishing} onClick={()=>void send('input',{type:'key',key})}>{key}</button>)}<button className="ui-button" disabled={finishing} onClick={()=>void send('input',{type:'scroll',deltaY:-450})}>Scroll up</button><button className="ui-button" disabled={finishing} onClick={()=>void send('input',{type:'scroll',deltaY:450})}>Scroll down</button></div></>}
    </section>;
    return expanded ? createPortal(browser, document.body) : browser;
}
