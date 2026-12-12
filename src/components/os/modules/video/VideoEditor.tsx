'use client';
import {useEffect,useRef,useState} from 'react';
import {editorUrl,type CraftApi,editorSnapshot,importEditorFile,videoEndpoint} from '@/lib/video/client';
import type {VideoEditor as EditorKind} from '@/lib/video/contracts';
import type {VideoOutput} from '@/lib/video/render';
import {loadPlayBoundBumpers} from '@/lib/video/bumpers';
import {savedBumpers} from '@/lib/video/bumperAssets';
import {videoSourceReferences} from '@/lib/video/source';
export default function VideoEditor({editor,companyId,projectId,sourceId,mediaIds,active,onReady,onError}:{editor:EditorKind;companyId:string;projectId:string;sourceId?:string;mediaIds:string[];active:boolean;onReady:(api:CraftApi|null)=>void;onError:(message:string)=>void}){
  const frame=useRef<HTMLIFrameElement>(null),apiRef=useRef<CraftApi|null>(null),checkpoint=useRef<File|null>(null);
  const media=useRef(mediaIds);media.current=mediaIds;
  const savedSource=useRef(sourceId);savedSource.current=sourceId;
  const [mounted,setMounted]=useState(active),[loading,setLoading]=useState(true);
  const callbacks=useRef({onReady,onError});callbacks.current={onReady,onError};
  useEffect(()=>{
    let cancelled=false;
    if(active){if(apiRef.current)callbacks.current.onReady(apiRef.current);setMounted(true);return;}
    callbacks.current.onReady(null);
    const stop=async()=>{try{if(apiRef.current)checkpoint.current=await editorSnapshot(apiRef.current,editor);}catch(e){callbacks.current.onError(`Could not checkpoint this edit: ${(e as Error).message}`);}finally{if(!cancelled){apiRef.current=null;setMounted(false);}}};
    void stop();return()=>{cancelled=true;};
  },[active,editor]);
  useEffect(()=>{
    if(!mounted)return;let cancelled=false;const controller=new AbortController();let timer:ReturnType<typeof setTimeout>|undefined;
    const start=async()=>{
      setLoading(true);const until=Date.now()+60000;let api:CraftApi|undefined;
      while(!cancelled&&Date.now()<until){
        api=(frame.current?.contentWindow as unknown as Record<string,CraftApi>)?.[editor];
        if(api){try{await api.commands();break;}catch{api=undefined;}}
        await new Promise<void>(resolve=>{timer=setTimeout(resolve,200);});
      }
      if(cancelled)return;if(!api)throw Error('The video editor did not start. Run the video:prepare build step and try again.');
      (api as CraftApi&{FileClass?:typeof File}).FileClass=(frame.current?.contentWindow as unknown as {File:typeof File}).File;
      const load=async(id:string)=>{const r=await fetch(`${videoEndpoint(companyId)}&fileId=${id}`,{signal:controller.signal});const f=await r.json();if(!r.ok)throw Error(f.error);const response=await fetch(f.url,{signal:controller.signal,credentials:'omit',redirect:'error'});if(!response.ok)throw Error('Could not load saved media.');return new File([await response.blob()],f.virtualName);};
      const source=checkpoint.current??(savedSource.current?await load(savedSource.current):null);
      if(!source){if(editor==='filmcraft'){await api.execute('file.newProject',{name:'Nucleas video'});await api.execute('file.newSequence',{name:'Main edit',width:1920,height:1080,fps:30});}else await api.execute('comp.new',{name:'Bumper',width:1920,height:1080,frameRate:30,duration:5,background:'#15191d'});}
      // Restore private media by immutable id. Never reuse another company's browser session.
      for(const id of media.current){if(cancelled)return;await importEditorFile(api,editor,await load(id));}
      if(source){if(editor==='filmcraft')await loadPlayBoundBumpers(api,savedBumpers(await source.text()));await importEditorFile(api,editor,source);const existing=new Set(videoSourceReferences(await source.text(),editor==='filmcraft'?'fcproj':'ecproj'));for(const id of media.current)if(!existing.has(id)){if(cancelled)return;await importEditorFile(api,editor,await load(id));}}
      if(editor==='effectcraft')await api.execute('playback.cacheWhenIdle',{value:false});
      if(cancelled)return;
      (api as CraftApi&{output?:VideoOutput}).output=(frame.current?.contentWindow as unknown as {nucleasVideoOutput:VideoOutput}).nucleasVideoOutput;
      apiRef.current=api;setLoading(false);callbacks.current.onReady(api);
    };
    void start().catch(e=>{if(!cancelled){setLoading(false);callbacks.current.onError(e.message);}});
    return()=>{cancelled=true;controller.abort();if(timer)clearTimeout(timer);apiRef.current=null;callbacks.current.onReady(null);};
  },[mounted,editor,companyId,projectId]);
  return <div className="relative flex min-h-0 flex-1 flex-col bg-[#18191c]">{mounted?<><p className="shrink-0 px-3 py-2 text-xs text-text-secondary md:hidden">Full editing workspace · swipe sideways to reach its panels, or rotate your device for more space.</p><div className="min-h-0 flex-1 overflow-auto" tabIndex={0} aria-label="Scrollable editing workspace"><iframe ref={frame} src={editorUrl(editor)} title={editor==='filmcraft'?'Video timeline':'Motion graphics editor'} className="h-full min-h-[480px] min-w-[960px] w-full border-0" sandbox="allow-scripts allow-same-origin allow-downloads" allow="fullscreen; clipboard-read; clipboard-write"/></div>{loading&&<div className="absolute inset-0 grid place-items-center bg-background/90 text-sm" role="status">Opening editor…</div>}</>:<p className="m-auto p-6 text-sm text-text-secondary">Editor suspended. It resumes when this window is visible.</p>}</div>;
}
