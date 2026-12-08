'use client';
import ErrorMessage from '@/components/os/errors/ErrorMessage';
import {useCallback,useEffect,useRef,useState} from 'react';
import {browserKey,browserTextChunks,createBrowserInputQueue,type BrowserCommand,type BrowserInput} from '@/lib/submissions/browserInputQueue';
type Frame={mimeType?:'image/png'|'image/jpeg';image:string;width:number;height:number;title:string;expiresAt:string};
export default function SubmissionBrowser({opportunityId,onChange}:{opportunityId:string;onChange:()=>void}){
    const [open,setOpen]=useState(false),[frame,setFrame]=useState<Frame>(),[error,setError]=useState(''),[busy,setBusy]=useState(false),[text,setText]=useState(''),[actualSize,setActualSize]=useState(false),[finishing,setFinishing]=useState(false);
    const changed=useRef(onChange),terminalPending=useRef(false);
    const visible=useRef(false),lastInteraction=useRef(0),viewport=useRef<HTMLDivElement>(null);
    useEffect(()=>{changed.current=onChange;},[onChange]);
    const createConnection=useCallback(()=>{
        const controller=new AbortController();
        const queue=createBrowserInputQueue(async({action,input})=>{
            try{
                const response=await fetch('/api/os/link-submission/handoff',{method:'POST',headers:{'Content-Type':'application/json'},signal:controller.signal,body:JSON.stringify({opportunityId,action,...(input?{input}:{})})});
                const data=await response.json();if(!response.ok)throw Error(data.error||'Browser unavailable.');
                if(controller.signal.aborted)return;
                setError('');
                if(action==='resume'||action==='close'){setOpen(false);setFrame(undefined);changed.current();window.dispatchEvent(new Event('nucleas:jobs-changed'));}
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
        const wheel=(event:WheelEvent)=>{event.preventDefault();event.stopPropagation();const deltaY=Math.max(-2000,Math.min(2000,event.deltaY*(event.deltaMode===1?16:event.deltaMode===2?frame?.height??900:1)));if(deltaY)void send('input',{type:'scroll',deltaY});};
        element.addEventListener('wheel',wheel,{passive:false});return()=>element.removeEventListener('wheel',wheel);
    },[open,frame?.height,send]);
    return <section className="submission-browser space-y-3" aria-label="Retained submission browser">
        <div className="flex flex-wrap gap-2"><button className={open?'ui-button':'ui-button-primary'} disabled={finishing} onClick={()=>{visible.current=true;lastInteraction.current=Date.now();void send('frame');}}>{open?'Refresh browser':'Open retained browser'}</button><button className={open?'ui-button-primary':'ui-button'} disabled={finishing} onClick={()=>void send('resume')}>Continue automation</button><button className="ui-button" disabled={finishing} onClick={()=>void send('close')}>Close session</button>{open&&<button className="ui-button" onClick={()=>{visible.current=false;setOpen(false);}}>Hide browser</button>}</div>
        <p className="text-sm text-text-secondary">This is the same browser and filled form. Click a field, then type or paste directly. Complete the required human step, then Continue automation. Actions affect the real site. The session expires after 15 minutes.</p>
        {error&&<ErrorMessage className="text-sm text-red-400">{error}</ErrorMessage>}
        {open&&frame&&<><p className="flex items-center gap-2 text-sm font-medium"><span aria-hidden="true" className={`h-2 w-2 shrink-0 rounded-full transition-colors ${busy?'bg-primary':'bg-text-secondary/40'}`}/>{frame.title}<button className="ui-button ml-auto shrink-0" aria-pressed={actualSize} onClick={()=>setActualSize(value=>!value)}>{actualSize?'Fit to window':'Actual size'}</button></p><div ref={viewport} className="overflow-auto rounded-lg border border-border bg-white">
            {/* Frames and typed text are transient; never stored or sent to a model. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img alt="Interactive retained directory page" src={`data:${frame.mimeType==='image/png'?'image/png':'image/jpeg'};base64,${frame.image}`} tabIndex={0} draggable={false} style={{width:actualSize?frame.width:'100%',maxWidth:actualSize?'none':frame.width,height:'auto'}} className="block mx-auto cursor-text focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
                onClick={e=>{e.currentTarget.focus({preventScroll:true});const r=e.currentTarget.getBoundingClientRect();void send('input',{type:'click',x:(e.clientX-r.left)*frame.width/r.width,y:(e.clientY-r.top)*frame.height/r.height});}}
                onKeyDown={e=>{const input=browserKey({...e,isComposing:e.nativeEvent.isComposing});if(input){e.preventDefault();e.stopPropagation();void send('input',input);}}}
                onPaste={e=>{e.preventDefault();e.stopPropagation();void typeText(e.clipboardData.getData('text/plain'));}}
            />
        </div><div className="flex flex-wrap gap-2"><input type="password" autoComplete="off" aria-label="Text to type into focused browser field" placeholder="Or enter text here, then click Type" className="ui-control min-w-0 flex-1" value={text} onChange={e=>setText(e.target.value)} /><button className="ui-button" disabled={finishing||!text} onClick={()=>{const value=text;void typeText(value).then(ok=>{if(ok)setText(current=>current===value?'':current);});}}>Type</button>{(['Tab','Enter','Backspace'] as const).map(key=><button key={key} className="ui-button" disabled={finishing} onClick={()=>void send('input',{type:'key',key})}>{key}</button>)}<button className="ui-button" disabled={finishing} onClick={()=>void send('input',{type:'scroll',deltaY:-450})}>Scroll up</button><button className="ui-button" disabled={finishing} onClick={()=>void send('input',{type:'scroll',deltaY:450})}>Scroll down</button></div></>}
    </section>;
}
