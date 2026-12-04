'use client';
import ErrorMessage from '@/components/os/errors/ErrorMessage';
import {useCallback,useEffect,useRef,useState} from 'react';
import {useWindowManager} from '@/hooks/os/useWindowManager';
import {videoEndpoint,videoPost} from '@/lib/video/client';
import AudioStudio from './video/AudioStudio';

type Project={_id:string;title:string;revision:number;mediaIds:string[]};
type SavedAudio={_id:string;name:string;extension:string;size:number;kind:string};
export default function AudioModule({payload,windowId}:{payload?:Record<string,string>;windowId:string}){
  const wm=useWindowManager(),root=useRef<HTMLDivElement>(null),operation=useRef(false);
  const [companyId,setCompanyId]=useState(payload?.companyId??''),[companies,setCompanies]=useState<{id:string;name:string}[]>([]);
  const [projects,setProjects]=useState<Project[]>([]),[project,setProject]=useState<Project|null>(null),[files,setFiles]=useState<SavedAudio[]>([]);
  const [title,setTitle]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState(''),[visible,setVisible]=useState(true);
  const [savedPreview,setSavedPreview]=useState<{url:string;name:string}|null>(null);
  const [editFileId,setEditFileId]=useState<string>();
  const [audioBusy,setAudioBusy]=useState(false);
  const locked=busy||audioBusy;
  const active=visible&&!wm.windows.find(w=>w.id===windowId)?.minimized;
  useEffect(()=>{const c=new AbortController();void fetch('/api/os/companies',{signal:c.signal}).then(r=>r.json()).then(b=>setCompanies(b.companies??[])).catch(e=>{if(!c.signal.aborted)setError(e.message);});return()=>c.abort();},[]);
  useEffect(()=>{const node=root.current;if(!node)return;let intersects=true;const update=()=>setVisible(intersects&&!document.hidden);const observer=new IntersectionObserver(([e])=>{intersects=e.isIntersecting;update();});observer.observe(node);document.addEventListener('visibilitychange',update);return()=>{observer.disconnect();document.removeEventListener('visibilitychange',update);};},[]);
  useEffect(()=>{if(!active)root.current?.querySelectorAll('audio').forEach(a=>a.pause());},[active]);
  const list=useCallback(async(signal?:AbortSignal)=>{const r=await fetch(`${videoEndpoint(companyId)}&studio=audio`,{signal});const b=await r.json();if(!r.ok)throw Error(b.error);setProjects(b.projects??[]);},[companyId]);
  const open=useCallback(async(id:string,signal?:AbortSignal)=>{const r=await fetch(`${videoEndpoint(companyId)}&id=${id}`,{signal});const b=await r.json();if(!r.ok)throw Error(b.error);if(b.project.studio!=='audio')throw Error('This is a video project. Open it in Video Studio.');setProject(b.project);setFiles((b.files??[]).filter((f:SavedAudio)=>b.project.mediaIds.includes(f._id)&&f.kind==='media'&&['wav','mp3','ogg','m4a','flac','aac'].includes(f.extension)));},[companyId]);
  useEffect(()=>{if(payload?.companyId)setCompanyId(payload.companyId);},[payload?.companyId]);
  useEffect(()=>{const c=new AbortController();setProject(null);setProjects([]);setFiles([]);setSavedPreview(null);setEditFileId(undefined);if(companyId)void list(c.signal).then(()=>payload?.companyId===companyId&&payload.projectId?open(payload.projectId,c.signal):undefined).catch(e=>{if(!c.signal.aborted)setError(e.message);});return()=>c.abort();},[companyId,list,open,payload?.companyId,payload?.projectId]);
  const run=async(fn:()=>Promise<void>)=>{if(operation.current)return;operation.current=true;setBusy(true);setError('');try{await fn();}catch(e){setError((e as Error).message);}finally{operation.current=false;setBusy(false);}};
  return <div ref={root} className="studio-shell flex h-full min-h-0 flex-col text-text-primary">
    <header className="studio-toolbar flex shrink-0 flex-wrap items-center gap-3 border-b border-border p-3"><div className="mr-auto"><strong>Audio Studio</strong><p className="text-xs text-text-secondary">{project?project.title:'Create, edit, and download audio'}</p></div><label className="sr-only" htmlFor={`audio-company-${windowId}`}>Company</label><select id={`audio-company-${windowId}`} className="ui-control max-w-[200px]" value={companyId} disabled={locked||Boolean(project)} onChange={e=>setCompanyId(e.target.value)}><option value="">Choose company</option>{companies.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select>{project&&<button className="ui-button" disabled={locked} onClick={()=>{setProject(null);setSavedPreview(null);setEditFileId(undefined);void run(()=>list());}}>Projects</button>}</header>
    {error&&<ErrorMessage className="shrink-0 p-3 text-sm text-error">{error}</ErrorMessage>}
    <div className="min-h-0 flex-1 overflow-y-auto">
      {!project?<div className="mx-auto max-w-3xl space-y-5 p-4"><section className="ui-card space-y-3 p-4"><h3 className="font-semibold">Create an audio project</h3><p className="text-sm text-text-secondary">Keep scripts, takes, and edited audio together. No video or work assignment is needed.</p><label className="block text-sm">Project name<input className="ui-control mt-1 w-full" maxLength={160} value={title} onChange={e=>setTitle(e.target.value)} placeholder="Website narration, game sounds, campaign music…"/></label><button className="ui-button-primary" disabled={busy||!companyId||!title.trim()} onClick={()=>void run(async()=>{const saved=await videoPost(companyId,{action:'create',studio:'audio',editor:'filmcraft',title,brief:''});await open(saved.id);})}>Create audio project</button></section><section className="space-y-2"><h3 className="font-semibold">Saved audio projects</h3>{projects.map(p=><button className="ui-card-interactive block w-full p-3 text-left" key={p._id} onClick={()=>void run(()=>open(p._id))}>{p.title}</button>)}{!projects.length&&<p className="text-sm text-text-secondary">{companyId?'Your audio projects will appear here.':'Choose a company to access its audio.'}</p>}</section></div>:<>
        <AudioStudio key={project._id} companyId={companyId} projectId={project._id} revision={project.revision} focusId={payload?.audioId} editFileId={editFileId} active={active} locked={busy} onBusyChange={setAudioBusy} standalone onClose={()=>{setProject(null);setSavedPreview(null);setEditFileId(undefined);void run(()=>list());}} onAdded={async()=>{setEditFileId(undefined);await open(project._id);}}/>
        <section className="space-y-3 p-4"><h3 className="font-semibold">Saved audio</h3><p className="text-xs text-text-secondary">Download a track for any project or application. Original takes and edited copies stay separate.</p>{files.map(f=><div key={f._id} className="flex flex-wrap items-center gap-3 rounded-lg border border-border p-3"><span className="min-w-0 flex-1 break-words text-sm">{f.name} · {(f.size/1024/1024).toFixed(1)} MB</span><button className="ui-button" disabled={locked} onClick={()=>{setSavedPreview(null);setEditFileId(f._id);}}>Edit a copy</button><button className="ui-button" disabled={locked} onClick={()=>void run(async()=>{const r=await fetch(`${videoEndpoint(companyId)}&fileId=${f._id}`);const b=await r.json();if(!r.ok)throw Error(b.error);setSavedPreview({name:f.name,url:b.url});})}>Listen / download</button></div>)}{savedPreview&&<div className="space-y-2"><p className="text-sm">{savedPreview.name}</p><audio controls preload="metadata" src={savedPreview.url} className="w-full"/><a className="text-sm text-primary" href={savedPreview.url} download={savedPreview.name}>Download audio</a></div>}{!files.length&&<p className="text-sm text-text-secondary">Save a generated take or import and edit a recording.</p>}</section>
      </>}
    </div>
  </div>;
}
