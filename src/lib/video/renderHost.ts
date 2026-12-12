// Public, credential-free controller used only inside the isolated render browser.
import {editorUrl,importEditorFile,editorSnapshot,hashVideo,type CraftApi} from './client';
import {renderVideoPreview,type VideoOutput} from './render';
import {inspectMedia} from './mediaAnalysis';
import {assembleStory} from './assemble';
import {movieHasNoAudio} from './mediaAudio';
import type {MediaEvidence,ProductionOptions,VideoStory} from './productionContract';
import {savedBumpers} from './bumperAssets';
import {loadPlayBoundBumpers} from './bumpers';
type InputFile={id:string;name:string;size:number;sha256:string;url:string;silent?:boolean;audioRole?:'narration'|'music'|'sound_effect';analysis?:MediaEvidence};
type Manifest={playBoundBrand?:boolean;editor:'filmcraft'|'effectcraft';source?:InputFile;media:InputFile[];mode?:'render'|'produce';editSaved?:boolean;options?:ProductionOptions};
const state:{status:string;progress:string;error?:string;size?:number;sha256?:string;technical?:{width:number;height:number;duration:number;frameDecoded:true}}={status:'idle',progress:''};
let output:File|null=null;
let sourceOutput:File|null=null,evidence:MediaEvidence|undefined,quality:unknown;
let resolveStage:((value:unknown)=>void)|undefined;
const stage=(name:string)=>{state.status=name;return new Promise<unknown>(resolve=>{resolveStage=resolve;});};
const controller=new AbortController();
async function inputFile(file:InputFile){
  const url=new URL(file.url);
  if(url.origin!=='https://s3.rogly.net'||!url.pathname.startsWith('/playbound/nucleas/creative/organizations/')||!/^[a-f0-9]{24}\.[a-z0-9]+$/.test(file.name))throw Error('Unexpected render input.');
  const response=await fetch(file.url,{credentials:'omit',redirect:'error',signal:controller.signal});
  if(!response.ok||!response.body)throw Error('Could not download render media.');
  const chunks:Uint8Array<ArrayBuffer>[]=[];const reader=response.body.getReader();let size=0;
  try{while(true){const{done,value}=await reader.read();if(done)break;size+=value.length;if(size>file.size||size>256*1024*1024)throw Error('Render media exceeds its saved size.');chunks.push(new Uint8Array(value));}}finally{await reader.cancel().catch(()=>{});}
  const blob=new File(chunks,file.name);
  if(blob.size!==file.size||await hashVideo(blob)!==file.sha256)throw Error('Render input failed its integrity check.');return blob;
}
async function run(manifest:Manifest){
  if(manifest.media.length>32||[...(manifest.source?[manifest.source]:[]),...manifest.media].reduce((n,f)=>n+f.size,0)>256*1024*1024)throw Error('Render inputs exceed the worker limit.');
  const frame=document.createElement('iframe');frame.src=editorUrl(manifest.editor);frame.setAttribute('sandbox','allow-scripts allow-same-origin allow-downloads');frame.width='1280';frame.height='720';document.body.append(frame);
  let api:CraftApi|undefined;
  const deadline=Date.now()+60000;
  while(Date.now()<deadline){api=(frame.contentWindow as unknown as Record<string,CraftApi>)?.[manifest.editor];if(api){try{await api.commands();break;}catch{api=undefined;}}await new Promise(r=>setTimeout(r,200));}
  if(!api)throw Error('The installed editor could not start.');
  const realm=frame.contentWindow as unknown as {File:typeof File;nucleasVideoOutput:VideoOutput};
  Object.assign(api,{FileClass:realm.File,output:realm.nucleasVideoOutput});
  const assemble=manifest.mode==='produce'&&!manifest.editSaved;
  if((!manifest.source||assemble)&&manifest.editor==='filmcraft')await api.execute('file.newProject',{name:'Video production'});
  const analyses:MediaEvidence[]=[];
  for(const file of manifest.media){state.progress=`Loading source media ${manifest.media.indexOf(file)+1}/${manifest.media.length}`;const bytes=await inputFile(file);await importEditorFile(api,manifest.editor,bytes);
    if(assemble){
      const silent=file.silent||movieHasNoAudio(JSON.parse(await(await editorSnapshot(api,'filmcraft')).text()),file.id);
      const nonSpeech=file.audioRole==='music'||file.audioRole==='sound_effect';
      evidence=file.analysis??await inspectMedia(bytes,file.id,!nonSpeech&&!silent&&(manifest.options?.captions??true),controller.signal,message=>{state.progress=message;});
      if(silent)evidence.audio='silent';if(nonSpeech){evidence.audio='non_speech';evidence.transcript=[];}evidence.audioRole=file.audioRole;analyses.push(evidence);await stage('analyze');state.status='running';
    }
  }
  if(manifest.source&&!assemble){
    const source=await inputFile(manifest.source);
    if(manifest.editor==='filmcraft')await loadPlayBoundBumpers(api,savedBumpers(await source.text()));
    await importEditorFile(api,manifest.editor,source);
  }
  if(assemble){
    state.progress='Directing the story';await stage('plan');state.progress='Selecting the cuts';await stage('compose');state.progress='Reviewing the edit';const {story}=await stage('review') as {story:VideoStory};state.status='running';
    sourceOutput=await assembleStory(api,story,analyses,manifest.options!,manifest.playBoundBrand);state.size=sourceOutput.size;state.sha256=await hashVideo(sourceOutput);await stage('save-source');state.status='running';
  }
  if(manifest.editor==='effectcraft')await api.execute('playback.cacheWhenIdle',{value:false});
  output=await renderVideoPreview(api,realm.nucleasVideoOutput,manifest.editor,message=>{state.progress=message;},controller.signal);
  frame.remove();
  const video=document.createElement('video'),url=URL.createObjectURL(output);video.muted=true;video.src=url;
  try{
    await new Promise<void>((resolve,reject)=>{const t=setTimeout(()=>reject(Error('Preview could not be decoded.')),20000);video.onloadeddata=()=>{clearTimeout(t);resolve();};video.onerror=()=>{clearTimeout(t);reject(Error('Rendered MP4 is not playable.'));};});
    if(!video.videoWidth||!video.videoHeight||!Number.isFinite(video.duration)||video.duration<=0||video.duration>1200)throw Error('Rendered video has invalid dimensions or duration.');
    const canvas=document.createElement('canvas');canvas.width=32;canvas.height=32;const context=canvas.getContext('2d');if(!context)throw Error('Frame validation unavailable.');context.drawImage(video,0,0,32,32);context.getImageData(0,0,32,32);
    state.technical={width:video.videoWidth,height:video.videoHeight,duration:video.duration,frameDecoded:true};
  }finally{video.removeAttribute('src');video.load();URL.revokeObjectURL(url);}
  if(manifest.mode==='produce'){
    const inspected=await inspectMedia(output,'000000000000000000000000',false,controller.signal,message=>{state.progress=message;});
    if(new Set(inspected.frames.map(f=>f.image)).size<2)throw Error('The rendered picture is frozen. The editable source was saved; render it again before review.');
    quality={frames:inspected.frames,duration:inspected.duration};await stage('quality');
  }
  state.size=output.size;state.sha256=await hashVideo(output);state.status='completed';state.progress='Preview rendered and decoded';
}
Object.assign(window,{nucleasRender:{
  start(manifest:Manifest){if(state.status!=='idle')throw Error('A render already started.');state.status='running';void run(manifest).catch(error=>{state.status='failed';state.error=String(error?.message??'Render failed').slice(0,300);});},
  status:()=>({...state}),
  evidence:()=>evidence,quality:()=>quality,
  resume(value:unknown){const resolve=resolveStage;resolveStage=undefined;if(!resolve)throw Error('No production stage is waiting.');resolve(value);},
  async chunk(offset:number){const file=state.status==='save-source'?sourceOutput:output;if(!file||!Number.isInteger(offset)||offset<0||offset>=file.size)throw Error('Invalid output range.');const bytes=new Uint8Array(await file.slice(offset,offset+256*1024).arrayBuffer());let binary='';for(let i=0;i<bytes.length;i+=16384)binary+=String.fromCharCode(...bytes.subarray(i,i+16384));return btoa(binary);},
  cancel(){controller.abort();output=null;document.querySelectorAll('iframe').forEach(f=>f.remove());},
}});
