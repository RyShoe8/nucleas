'use client';
import {useState} from 'react';
import {videoEndpoint,videoPost} from '@/lib/video/client';
export default function VideoAssetPicker({companyId,projectId,disabled,onImported,onError}:{companyId:string;projectId:string;disabled:boolean;onImported:()=>void;onError:(message:string)=>void}){
 const[assets,setAssets]=useState<{_id:string;name:string;projectId:string}[]|null>(null),[busy,setBusy]=useState(false);
 const load=async()=>{setBusy(true);try{const r=await fetch(`${videoEndpoint(companyId)}&library=1`);const b=await r.json();if(!r.ok)throw Error(b.error);setAssets(b.files.filter((f:{projectId:string})=>f.projectId!==projectId));}catch(e){onError((e as Error).message);}finally{setBusy(false);}};
 return <div className="shrink-0 border-b border-border px-3 py-2 text-xs"><button className="ui-button" disabled={disabled||busy} onClick={()=>assets?setAssets(null):void load()}>Import a saved bumper or video</button>{assets&&<div className="max-h-40 overflow-auto py-2">{assets.map(f=><button key={f._id} disabled={disabled||busy} className="ui-button m-1" onClick={()=>{setBusy(true);void videoPost(companyId,{action:'import-render',id:projectId,fileId:f._id}).then(()=>{setAssets(null);onImported();}).catch(e=>onError(e.message)).finally(()=>setBusy(false));}}>{f.name}</button>)}{!assets.length&&<p>Render a motion composition or another video first. Its output will appear here.</p>}</div>}</div>;
}
