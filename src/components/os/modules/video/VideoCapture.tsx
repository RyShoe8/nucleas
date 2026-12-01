'use client';
import {useEffect,useRef,useState} from 'react';
import {prepareRecordingSession,type RecordingSession} from '@/lib/captureRecording';
export default function VideoCapture({onCaptured,onError}:{onCaptured:(file:File)=>Promise<void>;onError:(message:string)=>void}){
 const session=useRef<RecordingSession|null>(null),timer=useRef<ReturnType<typeof setTimeout>|null>(null),[recording,setRecording]=useState(false),[seconds,setSeconds]=useState(30),[working,setWorking]=useState(false);
 useEffect(()=>()=>{if(timer.current)clearTimeout(timer.current);session.current?.cancel();},[]);
 const stop=async()=>{const s=session.current;if(!s)return;session.current=null;if(timer.current)clearTimeout(timer.current);setRecording(false);setWorking(true);try{const result=await s.stop();await onCaptured(result.videoFile);}catch(e){onError((e as Error).message);}finally{setWorking(false);}};
 const start=async()=>{setWorking(true);try{const s=await prepareRecordingSession({audioSource:'system',onShareEnded:()=>void stop()});session.current=s;s.begin();setRecording(true);timer.current=setTimeout(()=>void stop(),seconds*1000);}catch(e){onError((e as Error).message);}finally{setWorking(false);}};
 return <div className="flex flex-wrap items-center gap-2 border-b border-border p-3 text-xs"><strong>Capture a product or gameplay shot</strong><label>Seconds <input type="number" min={5} max={180} value={seconds} disabled={recording} onChange={e=>setSeconds(Number(e.target.value))} className="ui-control w-20"/></label>{recording?<button className="ui-button-primary" onClick={()=>void stop()}>Stop and import recording</button>:<button className="ui-button" disabled={working||seconds<5||seconds>180} onClick={()=>void start()}>Choose window and record</button>}<span className="text-text-secondary">{recording?'Recording — stops and imports automatically.':'Your existing screen-sharing picker chooses exactly what is recorded.'}</span></div>;
}
