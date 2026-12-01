import {Readable} from 'node:stream';
import {z} from 'zod';
import {createHash} from 'node:crypto';
import {captureCompanyPages} from './videoCapture';
import {creativeSlot} from './creativeSlot';
const requestSchema=z.object({id:z.string().regex(/^[a-f0-9]{24}$/),callback:z.string().url(),token:z.string().regex(/^[a-f0-9]{64}$/)}).strict();
export function validateVideoRenderRequest(input:unknown){
  const r=requestSchema.parse(input),url=new URL(r.callback);
  if(url.origin!=='https://nucleas.app'||url.pathname!==`/api/internal/video-renders/${r.id}`||url.search||url.hash||url.username||url.password)throw Error('Invalid video callback.');
  return r;
}
type RenderRequest=ReturnType<typeof validateVideoRenderRequest>;
type State={status:string;progress:string;error?:string;size?:number;sha256?:string;technical?:{width:number;height:number;duration:number;frameDecoded:true}};
type RenderHost={nucleasRender:{start:(manifest:unknown)=>void;status:()=>State;chunk:(offset:number)=>Promise<string>;evidence:()=>unknown;quality:()=>unknown;resume:(value:unknown)=>void}};
type Page={goto:(url:string,options?:object)=>Promise<unknown>;waitForFunction:(fn:()=>boolean,options?:unknown,wait?:object)=>Promise<unknown>;evaluate:<T,A=undefined>(fn:(arg:A)=>T|Promise<T>,arg?:A)=>Promise<T>};
type Context={newPage:()=>Promise<Page>;route:(pattern:string,handler:(route:{request:()=>{url:()=>string};continue:()=>Promise<void>;abort:()=>Promise<void>})=>Promise<void>)=>Promise<void>};
type Browser={newContext:(options:object)=>Promise<Context>;close:()=>Promise<void>};
type Launch=()=>Promise<Browser>;
const sleep=(ms:number)=>new Promise(r=>setTimeout(r,ms));
async function launch(){const{chromium}=await import('playwright' as string);return chromium.launch({headless:true,args:['--no-sandbox','--enable-unsafe-swiftshader']}) as Promise<Browser>;}
function safeError(error:unknown){return String(error instanceof Error?error.message:error).replace(/https?:\/\/\S+/g,'[remote resource]').replace(/[a-f0-9]{64}/gi,'[redacted]').slice(0,300);}

/** Only one costly render browser; ordinary browser tasks retain their own existing lifecycle. */
export class VideoRenderWorker{
  private active:{id:string;controller:AbortController}|null=null;
  constructor(private readonly launchBrowser:Launch=launch,private readonly send:typeof fetch=fetch){}
  start(input:unknown){
    const request=validateVideoRenderRequest(input);
    if(this.active)return {accepted:false,busy:true};
    const release=creativeSlot.acquire();if(!release)return {accepted:false,busy:true};
    const controller=new AbortController();this.active={id:request.id,controller};
    void this.run(request,controller).finally(()=>{if(this.active?.controller===controller)this.active=null;release();});
    return {accepted:true};
  }
  cancel(id:string){if(this.active?.id!==id)return false;this.active.controller.abort();return true;}
  get busy(){return Boolean(this.active);}
  private async run(request:RenderRequest,controller:AbortController){
    let browser:Browser|undefined;let timer:ReturnType<typeof setTimeout>|undefined;
    const call=async(body?:unknown)=>{
      const response=await this.send(request.callback,{method:body?'POST':'GET',headers:{Authorization:`Bearer ${request.token}`,...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined,redirect:'error',signal:AbortSignal.any([controller.signal,AbortSignal.timeout(300000)])});
      if(!response.ok){const detail=await response.json().catch(()=>null);throw Error(detail?.error??`Render authorization or callback failed (${response.status}).`);}return response.json();
    };
    const close=()=>{void browser?.close().catch(()=>{});};controller.signal.addEventListener('abort',close,{once:true});
    try{
      timer=setTimeout(()=>controller.abort(Error('Render exceeded the 40-minute worker limit.')),40*60000);
      let manifest=await call();
      if(manifest.capture?.length){
        await call({action:'heartbeat',progress:'Recording company pages'});
        const bytes=await captureCompanyPages(manifest.capture,controller.signal);
        const target=await call({action:'capture-upload',data:{size:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')}});
        const url=new URL(target.url);if(url.origin!=='https://s3.rogly.net'||!url.pathname.startsWith('/playbound/nucleas/creative/staging/'))throw Error('Invalid capture storage.');
        const stored=await this.send(target.url,{method:'PUT',headers:{'Content-Type':'application/octet-stream','Content-Length':String(bytes.length)},body:bytes,redirect:'error',signal:AbortSignal.any([controller.signal,AbortSignal.timeout(240000)])});if(!stored.ok)throw Error('Could not save captured footage.');
        await call({action:'capture-complete'});manifest=await call();
      }
      browser=await this.launchBrowser();if(controller.signal.aborted)throw Error('Render cancelled.');
      const context=await browser.newContext({viewport:{width:1280,height:800},serviceWorkers:'block',acceptDownloads:false});
      const origin=new URL(request.callback).origin;
      await context.route('**/*',async route=>{
        const url=new URL(route.request().url());
        const allowed=url.origin===origin&&['/video-studio/','/ffmpeg/','/animation-studio/assets/'].some(p=>url.pathname.startsWith(p))||url.origin==='https://s3.rogly.net'&&url.pathname.startsWith('/playbound/nucleas/creative/organizations/')||url.protocol==='https:'&&(url.hostname==='huggingface.co'||url.hostname.endsWith('.huggingface.co')||url.hostname.endsWith('.hf.co'));
        if(allowed)await route.continue();else await route.abort();
      });
      const page=await context.newPage();await page.goto(`${origin}/video-studio/render-host.html`,{waitUntil:'domcontentloaded',timeout:30000});
      await page.waitForFunction(()=>Boolean((globalThis as unknown as RenderHost).nucleasRender),undefined,{timeout:30000});
      await page.evaluate(input=>(globalThis as unknown as RenderHost).nucleasRender.start(input),manifest);
      const upload=async(url:string,size:number)=>{

      const chunks=async function*(){for(let offset=0;offset<size;){if(controller.signal.aborted)throw Error('Render cancelled.');const encoded=await page.evaluate(n=>(globalThis as unknown as RenderHost).nucleasRender.chunk(n),offset);const bytes=Buffer.from(encoded,'base64');if(!bytes.length||bytes.length>256*1024||offset+bytes.length>size)throw Error('Invalid render output chunk.');offset+=bytes.length;yield bytes;}};
      const response=await this.send(url,{method:'PUT',headers:{'Content-Type':'application/octet-stream','Content-Length':String(size)},body:Readable.toWeb(Readable.from(chunks())) as ReadableStream,duplex:'half',redirect:'error',signal:AbortSignal.any([controller.signal,AbortSignal.timeout(240000)])} as RequestInit);
      if(!response.ok)throw Error(`Could not store rendered video (${response.status}).`);
      };
      let state:State|undefined,lastHeartbeat=0;
      while(!controller.signal.aborted){
        state=await page.evaluate(()=>(globalThis as unknown as RenderHost).nucleasRender.status());
        if(state.status==='failed')throw Error(state.error??'The video editor could not render this project.');
        if(Date.now()-lastHeartbeat>10000){await call({action:'heartbeat',progress:state.progress||'Rendering preview'});lastHeartbeat=Date.now();}
        if(['analyze','plan','compose','review','save-source','quality'].includes(state.status)){
          let result:unknown;
          if(state.status==='save-source'){
            if(!state.size||!state.sha256)throw Error('No edited source bytes.');
            const saved=await call({action:'source-upload',data:{size:state.size,sha256:state.sha256}});
            const target=new URL(saved.url);if(target.origin!=='https://s3.rogly.net'||!target.pathname.startsWith('/playbound/nucleas/creative/staging/'))throw Error('Invalid source storage.');
            await upload(saved.url,state.size);result=await call({action:'source-complete'});
          }else{
            const data=state.status==='analyze'?await page.evaluate(()=>(globalThis as unknown as RenderHost).nucleasRender.evidence()):state.status==='quality'?await page.evaluate(()=>(globalThis as unknown as RenderHost).nucleasRender.quality()):undefined;
            result=await call({action:state.status,data});
          }
          await page.evaluate(value=>(globalThis as unknown as RenderHost).nucleasRender.resume(value),result);
        }
        if(state.status==='completed')break;await sleep(1000);
      }
      if(controller.signal.aborted||!state?.size||!state.sha256||!state.technical)throw Error('Render stopped before producing a validated preview.');
      const uploaded=await call({action:'upload',size:state.size,sha256:state.sha256,technical:state.technical});
      const destination=new URL(uploaded.url);if(destination.origin!=='https://s3.rogly.net'||!destination.pathname.startsWith('/playbound/nucleas/creative/staging/'))throw Error('Invalid render storage destination.');
      await upload(uploaded.url,state.size);
      // Retries only the idempotent receipt. It never starts another render or upload.
      let finished=false;for(let attempt=0;attempt<3&&!finished;attempt++){try{await call({action:'complete'});finished=true;}catch(error){if(controller.signal.aborted||attempt===2)throw error;await sleep(1000);}}
    }catch(error){
      if(!controller.signal.aborted||String(controller.signal.reason?.message).includes('40-minute'))await this.send(request.callback,{method:'POST',headers:{Authorization:`Bearer ${request.token}`,'Content-Type':'application/json'},body:JSON.stringify({action:'failed',error:safeError(controller.signal.aborted?controller.signal.reason:error)}),redirect:'error',signal:AbortSignal.timeout(10000)}).catch(()=>{});
    }finally{if(timer)clearTimeout(timer);controller.signal.removeEventListener('abort',close);await browser?.close().catch(()=>{});}
  }
}
export const videoRenderWorker=new VideoRenderWorker();
