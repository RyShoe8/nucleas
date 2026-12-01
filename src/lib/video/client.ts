import { MAX_VIDEO_BYTES,VIDEO_ENGINES,type VideoEditor,validateVideoEdits,VIDEO_COMMANDS } from './contracts';
import type {VideoOutput} from './render';
import {videoSourceReferences,compactVideoSource} from './source';
export type CraftApi={execute:(command:string,params?:Record<string,unknown>)=>Promise<unknown>;request:(method:string,params?:Record<string,unknown>)=>Promise<unknown>;commands:()=>Promise<{id:string;params:string}[]>;info:()=>Promise<unknown>;files:()=>Promise<{path:string;size:number}[]>;readFile:(path:string)=>Promise<Uint8Array>;importFiles?:(files:File[])=>Promise<{items:unknown[];errors:unknown[]}>;openProject?:(file:File)=>Promise<unknown>;addFile?:(file:File)=>Promise<unknown>;saveToBrowser?:(path:string)=>Promise<{path:string}>};
export const videoEndpoint=(companyId:string)=>`/api/os/video-projects?companyId=${encodeURIComponent(companyId)}`;
export async function videoPost(companyId:string,body:Record<string,unknown>){const r=await fetch(videoEndpoint(companyId),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});const data=await r.json();if(!r.ok)throw Error(data.error??'Video operation failed.');return data;}
export async function hashVideo(blob:Blob){
  const{createSHA256}=await import('hash-wasm');const hash=await createSHA256();
  for(let offset=0;offset<blob.size;offset+=1024*1024)hash.update(new Uint8Array(await blob.slice(offset,offset+1024*1024).arrayBuffer()));
  return hash.digest('hex');
}
export async function uploadVideo(companyId:string,projectId:string,revision:number,kind:'source'|'media'|'render',file:File,onProgress:(message:string)=>void){
  if(file.size<1||file.size>MAX_VIDEO_BYTES)throw Error('Choose a file up to 500 MB.');
  if(kind==='source')videoSourceReferences(await file.text(),file.name.split('.').pop()!);
  onProgress('Checking the file…');const sha256=await hashVideo(file);
  const upload=await videoPost(companyId,{action:'upload',projectId,revision,kind,name:file.name,size:file.size,sha256});
  const target=new URL(upload.url);if(target.origin!=='https://s3.rogly.net'||!target.pathname.startsWith('/playbound/nucleas/creative/staging/'))throw Error('Unexpected storage destination.');
  onProgress('Saving privately to Rogly…');
  const r=await fetch(upload.url,{method:'PUT',headers:{'Content-Type':'application/octet-stream'},body:file,credentials:'omit',redirect:'error'});
  if(!r.ok)throw Error('Video upload failed. Your local file has not been changed.');
  onProgress('Verifying the saved file…');return videoPost(companyId,{action:'complete',id:upload.id});
}
export function editorUrl(editor:VideoEditor){return `/video-studio/engines/${editor}/${VIDEO_ENGINES[editor]}/index.html?empty&fresh&norecover&nosw&storage=memory&frameworkers=0`;}
export async function editorSnapshot(api:CraftApi,editor:VideoEditor){
  const path=editor==='filmcraft'?'/nucleas.fcproj':'/nucleas.ecproj';
  const output=(api as CraftApi&{output?:VideoOutput}).output;if(output)output.capture=true;
  try{
    if(editor==='effectcraft')await api.saveToBrowser!(path);else await api.execute('file.saveAs',{path});
    const bytes=await api.readFile(path);if(!bytes.length||bytes.length>8*1024*1024)throw Error('The editor did not produce a bounded project file.');
    return new File([new Uint8Array(bytes)],editor==='filmcraft'?'project.fcproj':'project.ecproj',{type:'application/json'});
  }finally{if(output){output.capture=false;output.clear();}}
}
export async function importEditorFile(api:CraftApi,editor:VideoEditor,file:File){
  // The editor validates instanceof File in its own window, so transfer into that realm.
  const FileClass=(api as CraftApi&{FileClass?:typeof File}).FileClass;
  if(FileClass)file=new FileClass([file],file.name,{type:file.type,lastModified:file.lastModified});
  if(editor==='effectcraft')return api.addFile!(file);
  if(file.name.endsWith('.fcproj'))return api.openProject!(file);
  const result=await api.importFiles!([file]);if(result.errors?.length)throw Error(`Media import failed: ${JSON.stringify(result.errors).slice(0,300)}`);return result;
}
export async function applyVideoEdits(api:CraftApi,editor:VideoEditor,raw:unknown){
  const commands=validateVideoEdits(editor,raw),available=await api.commands();
  for(const op of commands)if(!available.some(c=>c.id===op.command))throw Error(`This installed editor does not support ${op.command}.`);
  const receipts=[];for(const op of commands){try{const result=await api.execute(op.command,op.params);receipts.push({command:op.command,result});}catch(error){throw Error(`Stopped after ${receipts.length} edits at ${op.command}: ${(error as Error).message}. Inspect the timeline before retrying; earlier edits are retained.`);}}
  return receipts;
}
export async function inspectEditor(api:CraftApi,editor:VideoEditor){
  const commands=(await api.commands()).filter(c=>Object.hasOwn(VIDEO_COMMANDS[editor],c.id)).map(c=>({id:c.id,params:c.params}));
  const snapshot=JSON.parse(await(await editorSnapshot(api,editor)).text());
  // No media bytes, filesystem credentials, or screen pixels go to a model in this metadata step.
  const fingerprint=await hashVideo(new Blob([JSON.stringify(editor==='filmcraft'?snapshot.project:snapshot)]));
  const text=JSON.stringify({commands,fingerprint,project:compactVideoSource(snapshot)});
  if(text.length>16000)throw Error('This timeline is too large for a focused AI edit. Work on a smaller sequence or composition; the full project remains editable and can still be saved.');
  return text;
}
export function sameInspectedEdit(editor:VideoEditor,left:string,right:string){
  try{const a=JSON.parse(left).fingerprint,b=JSON.parse(right).fingerprint;return Boolean(editor&&typeof a==='string'&&/^[a-f0-9]{64}$/.test(a)&&a===b);}catch{return false;}
}
