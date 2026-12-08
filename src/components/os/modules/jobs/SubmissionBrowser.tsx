'use client';
import ErrorMessage from '@/components/os/errors/ErrorMessage';
import {useCallback,useEffect,useRef,useState} from 'react';
import {browserKey,browserTextChunks,createBrowserInputQueue,type BrowserCommand,type BrowserInput} from '@/lib/submissions/browserInputQueue';
type Frame={image:string;width:number;height:number;title:string;expiresAt:string};
export default function SubmissionBrowser({opportunityId,onChange}:{opportunityId:string;onChange:()=>void}){
    const [open,setOpen]=useState(false),[frame,setFrame]=useState<Frame>(),[error,setError]=useState(''),[busy,setBusy]=useState(false),[text,setText]=useState('');
    const changed=useRef(onChange);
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
                else{setFrame(data);setOpen(true);}
            }catch(e){
                if(!controller.signal.aborted)setError(`${e instanceof Error?e.message:'Could not reach the browser.'} Queued input was stopped. Refresh the browser to check what arrived before typing again.`);
                throw e;
            }
        },setBusy);
        return {queue,controller};
    },[opportunityId]);
    const connection=useRef<ReturnType<typeof createConnection>|null>(null);
    useEffect(()=>{const current=createConnection();connection.current=current;setOpen(false);setFrame(undefined);setBusy(false);setText('');setError('');return()=>{current.queue.dispose();current.controller.abort();if(connection.current===current)connection.current=null;};},[createConnection]);
    const send=useCallback((action:BrowserCommand['action'],input?:BrowserInput)=>connection.current?.queue.enqueue({action,input})??Promise.resolve(false),[]);
    const typeText=useCallback(async(value:string)=>{
        if(value.length>20000){setError('Paste up to 20,000 characters at a time. Nothing was sent.');return false;}
        // Enqueue synchronously so a subsequent click cannot jump ahead of pasted text.
        return (await Promise.all(browserTextChunks(value).map(text=>send('input',{type:'text',text})))).every(Boolean);
    },[send]);
    useEffect(()=>{if(!open)return;const timer=setInterval(()=>{if(document.visibilityState==='visible')void send('frame');},4000);return()=>clearInterval(timer);},[open,send]);
    return <section className="submission-browser space-y-3" aria-label="Retained submission browser">
        <div className="flex flex-wrap gap-2"><button className={open?'ui-button':'ui-button-primary'} disabled={busy} onClick={()=>void send('frame')}>{open?'Refresh browser':'Open retained browser'}</button><button className={open?'ui-button-primary':'ui-button'} disabled={busy} onClick={()=>void send('resume')}>Continue automation</button><button className="ui-button" disabled={busy} onClick={()=>void send('close')}>Close session</button>{open&&<button className="ui-button" onClick={()=>setOpen(false)}>Hide browser</button>}</div>
        <p className="text-sm text-text-secondary">This is the same browser and filled form. Click a field, then type or paste directly. Complete the required human step, then Continue automation. Actions affect the real site. The session expires after 15 minutes.</p>
        {error&&<ErrorMessage className="text-sm text-red-400">{error}</ErrorMessage>}
        {open&&frame&&<><p className="text-sm font-medium">{frame.title}{busy&&<span className="ml-2 text-text-secondary" role="status">Updating browser…</span>}</p><div className="overflow-hidden rounded-lg border border-border bg-white">
            {/* Frames and typed text are transient; never stored or sent to a model. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img alt="Interactive retained directory page" src={`data:image/jpeg;base64,${frame.image}`} tabIndex={0} draggable={false} className="w-full cursor-text focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
                onClick={e=>{e.currentTarget.focus({preventScroll:true});const r=e.currentTarget.getBoundingClientRect();void send('input',{type:'click',x:(e.clientX-r.left)*frame.width/r.width,y:(e.clientY-r.top)*frame.height/r.height});}}
                onKeyDown={e=>{const input=browserKey({...e,isComposing:e.nativeEvent.isComposing});if(input){e.preventDefault();e.stopPropagation();void send('input',input);}}}
                onPaste={e=>{e.preventDefault();e.stopPropagation();void typeText(e.clipboardData.getData('text/plain'));}}
            />
        </div><div className="flex flex-wrap gap-2"><input type="password" autoComplete="off" aria-label="Text to type into focused browser field" placeholder="Or enter text here, then click Type" className="ui-control min-w-0 flex-1" value={text} onChange={e=>setText(e.target.value)} /><button className="ui-button" disabled={busy||!text} onClick={()=>{const value=text;void typeText(value).then(ok=>{if(ok)setText(current=>current===value?'':current);});}}>Type</button>{(['Tab','Enter','Backspace'] as const).map(key=><button key={key} className="ui-button" disabled={busy} onClick={()=>void send('input',{type:'key',key})}>{key}</button>)}<button className="ui-button" disabled={busy} onClick={()=>void send('input',{type:'scroll',deltaY:-450})}>Scroll up</button><button className="ui-button" disabled={busy} onClick={()=>void send('input',{type:'scroll',deltaY:450})}>Scroll down</button></div></>}
    </section>;
}
