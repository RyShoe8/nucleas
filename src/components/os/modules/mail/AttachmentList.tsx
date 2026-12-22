'use client';
import {useEffect,useRef,useState} from 'react';
import ErrorMessage from '@/components/os/errors/ErrorMessage';
import type { ThreadMessage } from '@/lib/mail/messages';
export default function AttachmentList({message}:{message:ThreadMessage}){
 const [busy,setBusy]=useState<string|null>(null),[error,setError]=useState('');
 const pending=useRef<AbortController|null>(null);
 useEffect(()=>()=>pending.current?.abort(),[]);
 async function download(id:string,name:string){
  const controller=new AbortController();pending.current=controller;setBusy(id);setError('');
  try{const res=await fetch(`/api/os/mail/attachments/${message.id}/${encodeURIComponent(id)}`,{signal:controller.signal});if(!res.ok)throw Error('Could not download this attachment. Reconnect the mailbox if access has expired.');const blob=await res.blob();if(controller.signal.aborted)return;const url=URL.createObjectURL(blob),link=document.createElement('a');link.href=url;link.download=name;link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}catch(e){if(!controller.signal.aborted)setError(e instanceof Error?e.message:'Download failed.');}finally{if(!controller.signal.aborted)setBusy(null);}
 }
 const files=message.attachments.filter(a=>!a.inline),inline=message.attachments.filter(a=>a.inline);
 const list=(items:typeof files)=><ul className="flex flex-wrap gap-2">{items.map(a=><li key={a.attachmentId}><button type="button" className="ui-button text-xs" disabled={!!busy} onClick={()=>void download(a.attachmentId,a.filename)}> {busy===a.attachmentId?'Downloading…':'Download'} {a.filename} <span className="text-text-secondary">({a.size>=1_000_000?(a.size/1_000_000).toFixed(1)+' MB':Math.max(1,Math.round(a.size/1000))+' KB'})</span></button></li>)}</ul>;
 if(!files.length&&!inline.length)return null;
 return <section aria-label="Email attachments" className="px-3 pb-3 space-y-2">{files.length>0&&<><h4 className="text-xs font-semibold">Attachments ({files.length})</h4>{list(files)}</>}{inline.length>0&&<details><summary className="cursor-pointer text-xs">Inline images & files ({inline.length})</summary>{list(inline)}</details>}{error&&<ErrorMessage>{error}</ErrorMessage>}</section>;
}
