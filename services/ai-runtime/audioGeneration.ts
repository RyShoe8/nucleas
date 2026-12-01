import {spawn} from 'node:child_process';
import {createReadStream} from 'node:fs';
import {mkdir,mkdtemp,readFile,readdir,rm,stat} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {resolve,join,sep} from 'node:path';
import {Readable} from 'node:stream';
import {z} from 'zod';
import {audioRequestSchema,audioMetricsSchema,AUDIO_MODELS,type AudioRequest} from '../../src/lib/video/audioContract';
import {creativeSlot} from './creativeSlot';

const ROOT=resolve('.cache/audio-runtime');
const SCRIPT=resolve('services/ai-runtime/audio/runtime.py');
const configSchema=z.record(z.enum(['narration','music','sound_effect']),z.object({python:z.string(),model:z.string(),source:z.string(),revision:z.string()}));
type EngineConfig=NonNullable<z.infer<typeof configSchema>['narration']>;
const requestSchema=z.object({id:z.string().regex(/^[a-f0-9]{24}$/),callback:z.string().url(),token:z.string().regex(/^[a-f0-9]{64}$/)}).strict();
export function validateAudioRequest(input:unknown){
  const request=requestSchema.parse(input),url=new URL(request.callback);
  if(url.origin!=='https://nucleas.app'||url.pathname!==`/api/internal/audio-generations/${request.id}`||url.search||url.hash||url.username||url.password)throw Error('Invalid audio callback.');
  return request;
}
const config=async()=>configSchema.parse(JSON.parse(await readFile(join(ROOT,'config.json'),'utf8')));
async function cleanAbandonedScratch(){
  const root=resolve(ROOT,'scratch');
  for(const entry of (await readdir(root,{withFileTypes:true}).catch(()=>[])).slice(0,100)){
    const target=resolve(root,entry.name);
    if(!entry.isDirectory()||entry.isSymbolicLink()||!/^take-[\w-]+$/.test(entry.name)||!target.startsWith(root+sep))continue;
    const info=await stat(target);if(info.mtimeMs<Date.now()-2*3600000)await rm(target,{recursive:true,force:true});
  }
}

/** No shell interpolation. Kill the process tree on cancellation, then wait before cleanup. */
export function pythonJson(executable:string,args:string[],body:unknown,signal:AbortSignal,cwd?:string):Promise<unknown>{
  return new Promise((accept,reject)=>{
    if(signal.aborted){reject(Error('Audio cancelled.'));return;}
    const child=spawn(executable,args,{windowsHide:true,detached:process.platform!=='win32',stdio:['pipe','pipe','pipe'],cwd});
    let output='',tail='',tooLarge=false;
    const abort=()=>{
      if(!child.pid)return;
      if(process.platform==='win32')spawn('taskkill',['/PID',String(child.pid),'/T','/F'],{windowsHide:true,stdio:'ignore'}).on('error',()=>child.kill());
      else{try{process.kill(-child.pid,'SIGKILL');}catch{child.kill('SIGKILL');}}
    };
    signal.addEventListener('abort',abort,{once:true});
    child.stdout.on('data',chunk=>{output+=chunk.toString();if(output.length>32000){tooLarge=true;abort();}});
    child.stderr.on('data',chunk=>{tail=(tail+chunk.toString()).slice(-1500);});
    child.on('error',error=>{signal.removeEventListener('abort',abort);reject(error);});
    child.on('close',code=>{
      signal.removeEventListener('abort',abort);
      if(signal.aborted||tooLarge){reject(Error(tooLarge?'Audio engine response exceeded its limit.':'Audio cancelled.'));return;}
      try{const parsed=JSON.parse(output);if(code!==0||parsed.error)throw Error(parsed.error??'Audio engine failed.');accept(parsed);}
      catch(error){reject(Error(output.trim()?(error as Error).message:`Audio engine could not start: ${tail.slice(-300)}`));}
    });
    child.stdin.on('error',()=>{});child.stdin.end(body?JSON.stringify(body):undefined);
  });
}

let healthCache:{until:number;value:unknown}|undefined;
export async function audioWorkerHealth(){
  if(healthCache&&healthCache.until>Date.now())return healthCache.value;
  const installed=await config().catch(()=>({} as z.infer<typeof configSchema>));
  const engines:Record<string,{ready:boolean;reason?:string;model:string}>={};
  // Sequential checks avoid loading several Python/torch runtimes together.
  for(const kind of Object.keys(AUDIO_MODELS) as AudioRequest['kind'][]){
    const engine=installed[kind];
    try{
      if(!engine)throw Error('Install this free engine on the creative worker with prepare-audio-runtime.py.');
      await pythonJson(engine.python,[SCRIPT,'--check',kind,JSON.stringify(engine)],undefined,AbortSignal.timeout(20000));
      engines[kind]={ready:true,model:AUDIO_MODELS[kind].name};
    }catch(error){engines[kind]={ready:false,reason:(error as Error).message.slice(0,300),model:AUDIO_MODELS[kind].name};}
  }
  const value={available:Object.values(engines).some(e=>e.ready),engines};healthCache={until:Date.now()+60000,value};return value;
}

type Generate=(request:AudioRequest,direction:unknown,engine:EngineConfig,path:string,signal:AbortSignal)=>Promise<unknown>;
const generate:Generate=(request,direction,engine,output,signal)=>pythonJson(engine.python,[SCRIPT],{request,direction,config:engine,output},signal);
const safeError=(error:unknown)=>String(error instanceof Error?error.message:error).replace(/https?:\/\/\S+/g,'[remote resource]').replace(/[a-f0-9]{64}/gi,'[redacted]').slice(0,500);

export class AudioGenerationWorker{
  private active:{id:string;controller:AbortController}|null=null;
  constructor(private readonly generateAudio:Generate=generate,private readonly send:typeof fetch=fetch,private readonly loadConfig=config){}
  get busy(){return Boolean(this.active);}
  start(raw:unknown){
    const request=validateAudioRequest(raw);if(this.active)return {accepted:false,busy:true};
    const release=creativeSlot.acquire();if(!release)return {accepted:false,busy:true};
    const controller=new AbortController();this.active={id:request.id,controller};
    void this.run(request,controller).finally(()=>{if(this.active?.controller===controller)this.active=null;release();});
    return {accepted:true};
  }
  cancel(id:string){if(this.active?.id!==id)return false;this.active.controller.abort();return true;}
  private async run(run:ReturnType<typeof validateAudioRequest>,controller:AbortController){
    let scratch:string|undefined,heartbeat:ReturnType<typeof setInterval>|undefined,progress='Directing the audio',heartbeating=false;
    const timeout=setTimeout(()=>controller.abort(Error('Audio exceeded the 35-minute worker limit.')),35*60000);
    const call=async(body?:unknown)=>{
      const response=await this.send(run.callback,{method:body?'POST':'GET',headers:{Authorization:`Bearer ${run.token}`,...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined,redirect:'error',signal:AbortSignal.any([controller.signal,AbortSignal.timeout(200000)])});
      const value=await response.json();if(!response.ok)throw Error(value.error??`Audio callback failed (${response.status}).`);return value;
    };
    try{
      const manifest=await call(),request=audioRequestSchema.parse(manifest.request),engine=(await this.loadConfig())[request.kind];
      if(!engine)throw Error('This free audio engine has not been installed on the creative worker.');
      heartbeat=setInterval(()=>{if(heartbeating)return;heartbeating=true;void call({action:'heartbeat',progress}).catch(()=>controller.abort()).finally(()=>{heartbeating=false;});},20000);
      let direction=manifest.direction;
      if(!direction){for(const stage of ['plan','write','review']){progress=`${stage==='plan'?'Planning':stage==='write'?'Writing':'Reviewing'} the audio direction`;direction=await call({action:'direct',stage});}}
      await mkdir(join(ROOT,'scratch'),{recursive:true});await cleanAbandonedScratch();scratch=await mkdtemp(join(ROOT,'scratch','take-'));
      for(let index=0;index<request.variants;index++){
        if(manifest.completed.includes(index))continue;
        const seed=(request.seed+index)%2147483647,path=join(scratch,`take-${index}.wav`);
        progress=`Generating ${request.kind.replace('_',' ')} · take ${index+1} of ${request.variants}`;
        await call({action:'heartbeat',progress});
        const metrics=audioMetricsSchema.parse(await this.generateAudio({...request,seed},direction,engine,path,controller.signal));
        const size=(await stat(path)).size;if(size>50*1024*1024||size<44)throw Error('The audio engine exceeded its output size limit.');
        const digest=createHash('sha256');for await(const chunk of createReadStream(path))digest.update(chunk);
        const upload=await call({action:'upload',index,seed,size,sha256:digest.digest('hex'),metrics,engine:{name:AUDIO_MODELS[request.kind].name,license:AUDIO_MODELS[request.kind].license,revision:engine.revision}});
        const destination=new URL(upload.url);if(destination.origin!=='https://s3.rogly.net'||!destination.pathname.startsWith('/playbound/nucleas/creative/staging/'))throw Error('Unexpected audio storage destination.');
        const stored=await this.send(upload.url,{method:'PUT',headers:{'Content-Type':'application/octet-stream','Content-Length':String(size)},body:Readable.toWeb(createReadStream(path)),duplex:'half',redirect:'error',signal:AbortSignal.any([controller.signal,AbortSignal.timeout(180000)])} as RequestInit);
        if(!stored.ok)throw Error('Could not save the generated audio.');
        await call({action:'complete',index});
      }
    }catch(error){
      if(!controller.signal.aborted||controller.signal.reason?.message?.includes('35-minute'))await this.send(run.callback,{method:'POST',headers:{Authorization:`Bearer ${run.token}`,'Content-Type':'application/json'},body:JSON.stringify({action:'failed',error:safeError(controller.signal.aborted?controller.signal.reason:error)}),redirect:'error',signal:AbortSignal.timeout(10000)}).catch(()=>{});
    }finally{
      clearTimeout(timeout);if(heartbeat)clearInterval(heartbeat);
      // Only this process's fresh scratch directory may be removed, after the child closes.
      if(scratch&&resolve(scratch).startsWith(resolve(ROOT,'scratch')+sep))await rm(scratch,{recursive:true,force:true}).catch(()=>{});
    }
  }
}
export const audioGenerationWorker=new AudioGenerationWorker();
