import {it,expect,vi} from 'vitest';
import {VideoRenderWorker,validateVideoRenderRequest} from './videoRender';
const id='a'.repeat(24),request={id,callback:`https://nucleas.app/api/internal/video-renders/${id}`,token:'b'.repeat(64)};
const waitDone=async(worker:VideoRenderWorker)=>{for(let n=0;n<100&&worker.busy;n++)await new Promise(r=>setTimeout(r,10));expect(worker.busy).toBe(false);};
it('accepts only a per-run Nucleas callback, never arbitrary network targets',()=>{
 expect(validateVideoRenderRequest(request)).toEqual(request);
 for(const callback of ['http://127.0.0.1/','https://example.com/',request.callback+'?leak=yes','https://nucleas.app/api/internal/video-renders/'+ 'c'.repeat(24)])expect(()=>validateVideoRenderRequest({...request,callback})).toThrow();
});
it('streams one render, keeps one slot and always destroys its browser',async()=>{
 const close=vi.fn(async()=>{}),evaluate=vi.fn(async(code:()=>unknown)=>String(code).includes('.status')?{status:'completed',size:3,sha256:'c'.repeat(64),technical:{width:640,height:360,duration:2,frameDecoded:true}}:String(code).includes('.chunk')?Buffer.from('abc').toString('base64'):undefined);
 const launch=async()=>({close,newContext:async()=>({route:async()=>{},newPage:async()=>({goto:async()=>{},waitForFunction:async()=>{},evaluate})})});
 let stored='';const actions:string[]=[];
 const send=vi.fn(async(_url:unknown,init:RequestInit)=>{
  if(init.method==='PUT'){stored=await new Response(init.body).text();return new Response('');}
  const body=init.body?JSON.parse(String(init.body)):null;if(!body)return Response.json({editor:'filmcraft',source:{},media:[]});actions.push(body.action);
  return Response.json(body.action==='upload'?{url:'https://s3.rogly.net/playbound/nucleas/creative/staging/output.mp4'}:{ok:true});
 });
 const worker=new VideoRenderWorker(launch as never,send as typeof fetch);
 expect(worker.start(request)).toEqual({accepted:true});expect(worker.start(request)).toMatchObject({busy:true});await waitDone(worker);
 expect(stored).toBe('abc');expect(actions).toEqual(['heartbeat','upload','complete']);expect(close).toHaveBeenCalledOnce();
});
it('releases its slot on failure and scrubs signed URLs from callback errors',async()=>{
 const launch=async()=>{throw Error('Failed https://s3.rogly.net/private?secret=signed');};
 const send=vi.fn(async(_url:unknown,_init?:RequestInit)=>Response.json({editor:'filmcraft'}));const worker=new VideoRenderWorker(launch,send as typeof fetch);
 worker.start(request);await waitDone(worker);const body=JSON.parse(String(send.mock.calls.at(-1)?.[1]?.body));expect(body.action).toBe('failed');expect(body.error).not.toContain('secret=');
});
it('cancellation stops the active browser without reporting completion',async()=>{
 const close=vi.fn(async()=>{});let release:(()=>void)|undefined;
 const launch=async()=>{await new Promise<void>(r=>{release=r;});return {close,newContext:vi.fn()};};
 const send=vi.fn(async()=>Response.json({editor:'filmcraft'})),worker=new VideoRenderWorker(launch as never,send as typeof fetch);
 worker.start(request);for(let i=0;i<50&&!release;i++)await new Promise(r=>setTimeout(r,5));expect(worker.cancel(id)).toBe(true);release!();await waitDone(worker);expect(close).toHaveBeenCalledOnce();expect(send).toHaveBeenCalledTimes(1);
});
