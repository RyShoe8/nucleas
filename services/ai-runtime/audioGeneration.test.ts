import {it,expect,vi} from 'vitest';
import {writeFile,access} from 'node:fs/promises';
import {AudioGenerationWorker,validateAudioRequest} from './audioGeneration';
import {creativeSlot} from './creativeSlot';
const id='a'.repeat(24),input={id,callback:`https://nucleas.app/api/internal/audio-generations/${id}`,token:'b'.repeat(64)};
const config=async()=>({music:{python:'unused',model:'unused',source:'unused',revision:'pinned'}});
const metrics={duration:20,sampleRate:48000,channels:2,peak:.5,rms:.1,lufs:-20,clippedFraction:0,silenceFraction:.1,warnings:[]};
async function done(worker:AudioGenerationWorker){for(let i=0;i<100&&worker.busy;i++)await new Promise(r=>setTimeout(r,10));expect(worker.busy).toBe(false);}
it('rejects callbacks outside the exact audio run',()=>{
  expect(validateAudioRequest(input)).toEqual(input);
  for(const callback of ['http://localhost/','https://evil.test/',input.callback+'?token=leak',input.callback.replace(id,'c'.repeat(24))])expect(()=>validateAudioRequest({...input,callback})).toThrow();
});
it('directs once, generates sequential variations, uploads real bytes and removes scratch',async()=>{
  const order:string[]=[],seeds:number[]=[],paths:string[]=[];let uploaded=0;
  const generate=vi.fn(async(request,_direction,_engine,path)=>{seeds.push(request.seed);paths.push(path);await writeFile(path,Buffer.alloc(100,17));return metrics;});
  const send=vi.fn(async(_url:unknown,init?:RequestInit)=>{
    if(init?.method==='PUT'){uploaded+=(await new Response(init.body).arrayBuffer()).byteLength;return new Response('');}
    const body=init?.body?JSON.parse(String(init.body)):null;
    if(!body)return Response.json({request:{kind:'music',brief:'Warm instrumental',variants:2,seed:42},completed:[]});
    order.push(body.action+(body.stage?':'+body.stage:''));return Response.json(body.action==='upload'?{url:'https://s3.rogly.net/playbound/nucleas/creative/staging/output.wav'}:{prompt:'Soft instrumental',negativePrompt:'speech'});
  });
  const worker=new AudioGenerationWorker(generate,send as typeof fetch,config);expect(worker.start(input)).toEqual({accepted:true});expect(creativeSlot.acquire()).toBeNull();await done(worker);
  expect(seeds).toEqual([42,43]);expect(uploaded).toBe(200);expect(order.filter(s=>s.startsWith('direct'))).toEqual(['direct:plan','direct:write','direct:review']);expect(order.filter(s=>s==='complete')).toHaveLength(2);
  for(const path of paths)await expect(access(path)).rejects.toThrow();const release=creativeSlot.acquire();expect(release).not.toBeNull();release!();
});
it('cancels generation before upload and frees the slot',async()=>{
  let started=false;
  const generate=async(_r:unknown,_d:unknown,_e:unknown,_p:string,signal:AbortSignal)=>{started=true;return new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(Error('cancelled')),{once:true}));};
  const send=vi.fn(async()=>Response.json({request:{kind:'music',brief:'Soft music'},direction:{prompt:'Soft'},completed:[]}));
  const worker=new AudioGenerationWorker(generate,send as typeof fetch,config);worker.start(input);for(let i=0;i<30&&!started;i++)await new Promise(r=>setTimeout(r,10));expect(started).toBe(true);worker.cancel(id);await done(worker);expect(send).toHaveBeenCalledTimes(2);
});
it('does not upload to an untrusted target and reports a useful failure',async()=>{
  const generate=async(_r:unknown,_d:unknown,_e:unknown,path:string)=>{await writeFile(path,Buffer.alloc(100));return metrics;};
  const send=vi.fn(async(_url:unknown,init?:RequestInit)=>Response.json(!init?.body?{request:{kind:'music',brief:'Soft music'},direction:{prompt:'Soft'},completed:[]}:{url:'https://evil.test/upload'}));
  const worker=new AudioGenerationWorker(generate,send as typeof fetch,config);worker.start(input);await done(worker);const last=JSON.parse(String(send.mock.calls.at(-1)?.[1]?.body));expect(last.action).toBe('failed');expect(last.error).toContain('Unexpected audio storage');expect(send.mock.calls.every(c=>c[1]?.method!=='PUT')).toBe(true);
});
