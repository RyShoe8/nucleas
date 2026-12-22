import {beforeAll,afterAll,beforeEach,afterEach,it,expect,vi} from 'vitest';
import mongoose,{Types} from 'mongoose';
import {MongoMemoryServer} from 'mongodb-memory-server-core';
import {createHash} from 'node:crypto';
const mocks=vi.hoisted(()=>({ask:vi.fn(),request:vi.fn(),verify:vi.fn(),viewer:vi.fn(),storage:vi.fn()}));
vi.mock('@/lib/companies/companyProfile',()=>({getCompanyProfile:async()=>({id:'b'.repeat(24)}),loadCompanyViewer:mocks.viewer}));
vi.mock('@/lib/companies/teamAssignments',()=>({ensureTeamAssignment:vi.fn()}));
vi.mock('@/lib/companies/teamConsult',()=>({companyBrief:async()=> 'Approved Voice. Company makes software.'}));
vi.mock('@/lib/ai/engine/ask',()=>({askEngine:mocks.ask}));
vi.mock('@/lib/ai/engine/select',()=>({readEngineSettings:async()=>({defaultCostLevel:'medium'})}));
vi.mock('./storage',()=>({videoStorage:mocks.storage,videoUrl:async()=> 'https://s3.rogly.net/playbound/nucleas/creative/staging/audio.wav',verifyVideoObject:mocks.verify}));
import {AudioGeneration} from '@/lib/models/AudioGeneration';
import {VideoProject,VideoFile,VideoRender} from '@/lib/models/VideoStudio';
import {audioCallback,enqueueAudio,actOnAudio,listAudio,dispatchAudioGenerations,activeAudioSources} from './audioGeneration';
import {enqueueVideoRender} from './background';
const viewer={userId:'a'.repeat(24),organizationId:new Types.ObjectId(),employeeId:null,role:'Administrator' as const},company='b'.repeat(24),token='c'.repeat(64),hash=createHash('sha256').update(token).digest('hex');
const request={kind:'music',brief:'Warm original instrumental for a product demo',duration:20};
const metrics={duration:20,sampleRate:48000,channels:2,peak:.8,rms:.1,lufs:-20,clippedFraction:0,silenceFraction:.1,warnings:['Listen before use.']};
let db:MongoMemoryServer;
beforeAll(async()=>{db=await MongoMemoryServer.create();await mongoose.connect(db.getUri());});
afterAll(async()=>{await mongoose.disconnect();await db.stop();});
beforeEach(async()=>{await Promise.all([AudioGeneration.deleteMany({}),VideoProject.deleteMany({}),VideoFile.deleteMany({}),VideoRender.deleteMany({})]);vi.clearAllMocks();mocks.viewer.mockResolvedValue(viewer);mocks.storage.mockResolvedValue({request:mocks.request,destroy(){}});mocks.request.mockResolvedValue({});mocks.verify.mockResolvedValue({etag:'verified'});vi.stubEnv('NUCLEAS_BROWSER_WORKER_URL','https://worker.example');vi.stubEnv('NUCLEAS_BROWSER_WORKER_SECRET','test-worker-secret');vi.stubGlobal('fetch',vi.fn(async()=>Response.json({engines:{music:{ready:true}}})));});
afterEach(()=>{vi.unstubAllGlobals();vi.unstubAllEnvs();});
async function fixture(){const project=await VideoProject.create({organizationId:viewer.organizationId,companyId:company,userId:viewer.userId,title:'Audio video',editor:'filmcraft'});const queued=await enqueueAudio(viewer,company,String(project._id),request);await AudioGeneration.updateOne({_id:queued.id},{$set:{status:'running',tokenHash:hash,leaseUntil:new Date(Date.now()+600000)}});return {project,id:queued.id};}
it('uses the shared paid planner → worker → review flow with resumable stages',async()=>{
  const f=await fixture();mocks.ask.mockImplementation(async(input)=>{const output=input.need==='plan'?{approach:'Original instrumental',workerBrief:'Space for the narrator'}:input.need==='write'?{prompt:'Warm instrumental with sparse percussion',negativePrompt:'speech, vocals',notes:[]}:{approved:true,feedback:'Fits the company'};const text=JSON.stringify(output);expect(input.validate(text)).toBeNull();input.onAttempt({model:input.need==='write'?'rogly':'paid',free:input.need==='write',costMicros:5});return {text};});
  for(const stage of ['plan','plan','write','write','review'])await audioCallback(f.id,token,{action:'direct',stage});
  expect(mocks.ask.mock.calls.map(c=>c[0].need)).toEqual(['plan','write','review']);expect(mocks.ask.mock.calls[1][0].user).toContain('Space for the narrator');expect((await AudioGeneration.findById(f.id))?.direction.prompt).toContain('Warm');expect((await AudioGeneration.findById(f.id))?.modelTrace).toHaveLength(3);
});
it('verifies uploads, retains review takes, and adds only a human-chosen edited WAV',async()=>{
  const f=await fixture();await AudioGeneration.updateOne({_id:f.id},{$set:{direction:{prompt:'Warm music'}}});
  const data={action:'upload',index:0,seed:42,size:100,sha256:'e'.repeat(64),metrics,engine:{name:'ACE-Step 1.5',license:'MIT',revision:'pinned'}};
  const upload=await audioCallback(f.id,token,data);expect(await audioCallback(f.id,token,data)).toEqual(upload);
  await expect(audioCallback(f.id,token,{...data,sha256:'f'.repeat(64)})).rejects.toThrow(/different take/);
  await audioCallback(f.id,token,{action:'complete',index:0});await audioCallback(f.id,token,{action:'complete',index:0});
  const run=await AudioGeneration.findById(f.id);expect(run?.status).toBe('ready');expect(mocks.verify).toHaveBeenCalledTimes(1);expect((await VideoProject.findById(f.project._id))?.mediaIds).toHaveLength(0);expect(await activeAudioSources(f.project._id)).toEqual([String(run?.variants[0].fileId)]);
  const edited=await VideoFile.create({organizationId:viewer.organizationId,companyId:company,projectId:f.project._id,userId:viewer.userId,name:'edited.wav',extension:'wav',kind:'media',state:'complete',size:100,sha256:'f'.repeat(64)});
  const accept={fileId:String(edited._id),sourceFileId:String(run?.variants[0].fileId),edit:{start:0,end:19,gainDb:-3,fadeIn:.1,fadeOut:.2}};
  await actOnAudio(viewer,company,f.id,'accept',accept,String(f.project._id));expect((await AudioGeneration.findById(f.id))?.status).toBe('accepted');expect((await VideoProject.findById(f.project._id))?.mediaIds.map(String)).toEqual([String(edited._id)]);expect((await VideoFile.findById(edited._id))?.generatedAudio.kind).toBe('music');expect(await activeAudioSources(f.project._id)).toEqual([]);
});
it('isolates companies, projects and tokens; cancellation revokes outstanding output',async()=>{
  const f=await fixture();await expect(listAudio({...viewer,organizationId:new Types.ObjectId()},company,String(f.project._id))).rejects.toThrow(/not found/);
  await expect(actOnAudio(viewer,company,f.id,'cancel',undefined,String(new Types.ObjectId()))).rejects.toThrow(/not found/);
  await expect(audioCallback(f.id,'d'.repeat(64),{action:'heartbeat',progress:'test'})).rejects.toThrow(/cancelled/);
  await actOnAudio(viewer,company,f.id,'cancel');await expect(audioCallback(f.id,token,{action:'heartbeat',progress:'late'})).rejects.toThrow(/cancelled/);
});
it('releases the storage lease on provider failure and rejects silent or wrong-model output',async()=>{
  const f=await fixture();await AudioGeneration.updateOne({_id:f.id},{$set:{direction:{prompt:'Music'}}});
  const data={action:'upload',index:0,seed:42,size:100,sha256:'e'.repeat(64),metrics,engine:{name:'ACE-Step 1.5',license:'MIT',revision:'pin'}};
  mocks.storage.mockRejectedValueOnce(Error('Storage unavailable'));await expect(audioCallback(f.id,token,data)).rejects.toThrow(/Storage/);expect((await VideoProject.findById(f.project._id))?.storageLease).toBeUndefined();
  await expect(audioCallback(f.id,token,{...data,metrics:{...metrics,rms:0}})).rejects.toThrow(/silent/);
  await expect(audioCallback(f.id,token,{...data,engine:{...data.engine,name:'unknown'}})).rejects.toThrow(/Unexpected/);
});
it('serializes active audio, blocks production until it finishes, and requeues a busy worker',async()=>{
  const f=await fixture();expect((await enqueueAudio(viewer,company,String(f.project._id),request)).id).toBe(f.id);await expect(enqueueVideoRender(viewer,company,String(f.project._id),{duration:20})).rejects.toThrow(/audio/);
  await AudioGeneration.updateOne({_id:f.id},{$set:{status:'queued'}});vi.stubGlobal('fetch',vi.fn(async()=>new Response('',{status:409})));expect(await dispatchAudioGenerations()).toEqual({dispatched:false});const run=await AudioGeneration.findById(f.id);expect(run?.status).toBe('queued');expect(run?.attempts).toBe(0);expect(run?.tokenHash).toBeUndefined();
});
