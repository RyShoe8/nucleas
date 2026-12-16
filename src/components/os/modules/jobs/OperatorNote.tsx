'use client';
import {useEffect,useRef,useState} from 'react';

export default function OperatorNote({change,disabled,busy}:{busy:(value:boolean)=>void;change:(value:string)=>void;disabled:boolean}){
    const [value,setValue]=useState(''),[state,setState]=useState<'idle'|'starting'|'recording'|'processing'>('idle');
    const [error,setError]=useState('');
    const audio=useRef<MediaRecorder|null>(null);
    const live=useRef(false);
    const transcription=useRef<AbortController|null>(null);
    const timer=useRef<ReturnType<typeof setTimeout>|undefined>(undefined);
    const update=(text:string)=>{const next=text.slice(0,360);setValue(next);change(next);};
    function release(){
        clearTimeout(timer.current);
        audio.current?.stream.getTracks().forEach(t=>t.stop());
        audio.current=null;
    }
    useEffect(()=>{live.current=true;return ()=>{live.current=false;transcription.current?.abort();release();};},[]);
    useEffect(()=>{busy(state!=='idle');return ()=>busy(false);},[busy,state]);
    async function dictate(){
        if(audio.current?.state==='recording'){audio.current.stop();return;}
        setState('starting');setError('');
        let stream:MediaStream|undefined;
        try{
            stream=await navigator.mediaDevices.getUserMedia({audio:true});
            if(!live.current){stream.getTracks().forEach(t=>t.stop());return;}
            const recorder=new MediaRecorder(stream);
            audio.current=recorder;
            const parts:Blob[]=[];
            recorder.ondataavailable=e=>{if(e.data.size)parts.push(e.data);};
            recorder.onstop=async()=>{
                if(!live.current)return;
                release();setState('processing');
                try{
                    const body=new FormData();
                    body.append('file',new Blob(parts,{type:recorder.mimeType}),'correction.webm');
                    transcription.current=new AbortController();
                    const r=await fetch('/api/voice/stt',{method:'POST',body,signal:transcription.current.signal});
                    const data=await r.json();
                    if(!r.ok||!data.text)throw Error(data.error||'No speech was detected.');
                    if(live.current)update([value,data.text].filter(Boolean).join(' '));
                }catch(err){if(live.current)setError(err instanceof Error?err.message:'Unable to transcribe.');}
                finally{if(live.current)setState('idle');}
            };
            recorder.start();setState('recording');
            timer.current=setTimeout(()=>{if(recorder.state==='recording')recorder.stop();},20000);
        }catch{stream?.getTracks().forEach(t=>t.stop());release();setState('idle');setError('Microphone unavailable. Type your correction instead.');}
    }
    return <details>
        <summary className="text-xs cursor-pointer">Tell Nucleas what changed</summary>
        <textarea className="ui-input w-full" maxLength={360} rows={2} aria-label="Correction for the next step" disabled={disabled||state!=='idle'} value={value} onChange={e=>update(e.target.value)} placeholder="I opened the correct form. Keep the category I selected."/>
        <button type="button" className="ui-button" disabled={disabled||state==='processing'||state==='starting'} onClick={()=>void dictate()}>{state==='recording'?'Stop dictation':state==='processing'?'Transcribing…':state==='starting'?'Starting…':'Dictate'}</button>
        <p className="text-xs">Review before continuing. Leave out passwords and verification codes.</p>
        {error&&<p role="alert">{error}</p>}
    </details>
}
