import {beforeAll,afterAll,beforeEach,afterEach,it,expect,vi} from 'vitest';
import mongoose,{Types} from 'mongoose';
import {MongoMemoryServer} from 'mongodb-memory-server-core';
const mocks=vi.hoisted(()=>({request:vi.fn(),verify:vi.fn(),fetch:vi.fn()}));
vi.mock('@/lib/companies/companyProfile',()=>({getCompanyProfile:async(_viewer:unknown,id:string)=>id==='b'.repeat(24)?{id}:null}));
vi.mock('@/lib/companies/teamAssignments',()=>({ensureTeamAssignment:vi.fn()}));
vi.mock('./storage',()=>({videoStorage:async()=>({request:mocks.request,destroy(){}}),videoUrl:async()=> 'https://s3.rogly.net/playbound/nucleas/creative/staging/test.mp4',verifyVideoObject:mocks.verify}));
import {VideoProject,VideoFile,VideoRender} from '@/lib/models/VideoStudio';
import {enqueueVideoRender,dispatchVideoRenders,cancelVideoRender,authorizeVideoRender,videoRenderCallback,videoRenderManifest} from './background';
import {cleanupVideoStorage} from './cleanup';
const viewer={userId:'a'.repeat(24),organizationId:new Types.ObjectId(),employeeId:null,role:'Administrator' as const},company='b'.repeat(24);
let db:MongoMemoryServer;
beforeAll(async()=>{db=await MongoMemoryServer.create();await mongoose.connect(db.getUri());});
afterAll(async()=>{await mongoose.disconnect();await db.stop();});
beforeEach(async()=>{await Promise.all([VideoProject.deleteMany({}),VideoFile.deleteMany({}),VideoRender.deleteMany({})]);vi.clearAllMocks();vi.stubEnv('NUCLEAS_BROWSER_WORKER_URL','https://worker.example');vi.stubEnv('NUCLEAS_BROWSER_WORKER_SECRET','test-worker-secret');vi.stubGlobal('fetch',mocks.fetch);mocks.fetch.mockResolvedValue(new Response('{}',{status:202}));mocks.verify.mockResolvedValue({etag:'verified'});mocks.request.mockResolvedValue({completed:true});});
afterEach(()=>{vi.unstubAllGlobals();vi.unstubAllEnvs();});
async function fixture(){const id=new Types.ObjectId();const source=await VideoFile.create({organizationId:viewer.organizationId,companyId:company,projectId:id,userId:viewer.userId,name:'edit.fcproj',extension:'fcproj',kind:'source',state:'complete',size:123,sha256:'e'.repeat(64),revision:1,createdAt:new Date(Date.now()-90*86400000)});const p=await VideoProject.create({_id:id,organizationId:viewer.organizationId,companyId:company,userId:viewer.userId,title:'Video',editor:'filmcraft',sourceId:source._id,revision:1});return {p,source};}
async function dispatched(){const{p,source}=await fixture();const run=await enqueueVideoRender(viewer,company,String(p._id));await dispatchVideoRenders();const sent=JSON.parse(mocks.fetch.mock.calls[0][1].body);return {p,source,run,token:sent.token as string};}
it('queues one immutable version, deduplicates requests and enforces company/tenant scope',async()=>{
 const{p}=await fixture();const first=await enqueueVideoRender(viewer,company,String(p._id));expect(await enqueueVideoRender(viewer,company,String(p._id))).toEqual(first);expect(await VideoRender.countDocuments()).toBe(1);
 await expect(enqueueVideoRender({...viewer,organizationId:new Types.ObjectId()},company,String(p._id))).rejects.toThrow();await expect(enqueueVideoRender(viewer,'d'.repeat(24),String(p._id))).rejects.toThrow();
});
it('requeues busy workers without burning an attempt and fences cancelled tokens',async()=>{
 const{p}=await fixture();const run=await enqueueVideoRender(viewer,company,String(p._id));mocks.fetch.mockResolvedValueOnce(new Response('{}',{status:409}));await dispatchVideoRenders();expect(await VideoRender.findById(run.id).lean()).toMatchObject({status:'queued',attempts:0});
 await dispatchVideoRenders();const token=JSON.parse(mocks.fetch.mock.calls[1][1].body).token;
 await cancelVideoRender(viewer,company,run.id);await expect(authorizeVideoRender(run.id,token)).rejects.toThrow();expect((await VideoRender.findById(run.id))?.status).toBe('cancelled');
});
it('sends renders to the video-only worker first and falls back to the main worker when it is busy',async()=>{
 vi.stubEnv('NUCLEAS_VIDEO_WORKER_URL','https://worker.example/video-worker/');
 const{p}=await fixture();const run=await enqueueVideoRender(viewer,company,String(p._id));
 mocks.fetch.mockResolvedValueOnce(new Response('{}',{status:409}));
 expect(await dispatchVideoRenders()).toMatchObject({dispatched:true,id:run.id});
 expect(mocks.fetch.mock.calls.map(c=>c[0])).toEqual(['https://worker.example/video-worker/video/render','https://worker.example/video/render']);
 expect(await VideoRender.findById(run.id).lean()).toMatchObject({status:'running',attempts:1});
 mocks.fetch.mockClear();await cancelVideoRender(viewer,company,run.id);
 expect(mocks.fetch.mock.calls.map(c=>c[0]).sort()).toEqual(['https://worker.example/video-worker/video/cancel','https://worker.example/video/cancel']);
});
it('reconciles a promoted export before retrying an expired render',async()=>{
 const {run,token}=await dispatched();
 await videoRenderCallback(run.id,token,{action:'upload',size:1234,sha256:'f'.repeat(64),technical:{width:640,height:360,duration:2,frameDecoded:true}});
 const saved=await VideoRender.findById(run.id);
 await VideoFile.updateOne({_id:saved!.outputFileId},{$set:{state:'complete'},$unset:{expiresAt:1}});
 await VideoRender.updateOne({_id:run.id},{$set:{leaseUntil:new Date(0)}});
 await dispatchVideoRenders();
 expect((await VideoRender.findById(run.id))?.status).toBe('completed');
 expect(mocks.fetch).toHaveBeenCalledOnce();
});
it('rotates the callback token after an interrupted attempt',async()=>{
 const{run,token}=await dispatched();await VideoRender.updateOne({_id:run.id},{$set:{leaseUntil:new Date(0)}});await dispatchVideoRenders();await expect(authorizeVideoRender(run.id,token)).rejects.toThrow();expect((await VideoRender.findById(run.id))?.attempts).toBe(2);
 await VideoRender.updateOne({_id:run.id},{$set:{leaseUntil:new Date(0)}});await dispatchVideoRenders();expect((await VideoRender.findById(run.id))?.status).toBe('failed');
});
it('verifies an output once and completes idempotently without approving or publishing',async()=>{
 const{run,token,source}=await dispatched();expect((await videoRenderManifest(run.id,token)).source?.id).toBe(String(source._id));
 const input={action:'upload',size:1234,sha256:'f'.repeat(64),technical:{width:640,height:360,duration:2,frameDecoded:true}};
 await videoRenderCallback(run.id,token,input);await videoRenderCallback(run.id,token,input);
 expect(await VideoFile.countDocuments({kind:'render'})).toBe(1);
 await videoRenderCallback(run.id,token,{action:'complete'});await videoRenderCallback(run.id,token,{action:'complete'});
 expect(mocks.verify).toHaveBeenCalledOnce();const output=await VideoFile.findOne({kind:'render'}).lean();expect(String(output?.sourceId)).toBe(String(source._id));expect(output?.approvedAt).toBeUndefined();expect(output?.state).toBe('complete');
});
it('pins queued source versions during cleanup and releases them after cancellation',async()=>{
 const{p,source}=await fixture();const run=await enqueueVideoRender(viewer,company,String(p._id));
 for(let n=0;n<3;n++){const f=await VideoFile.create({organizationId:viewer.organizationId,companyId:company,projectId:p._id,userId:viewer.userId,name:'new.fcproj',extension:'fcproj',kind:'source',state:'complete',size:123,sha256:'f'.repeat(64),revision:n+2});await VideoProject.updateOne({_id:p._id},{$set:{sourceId:f._id}});}
 await cleanupVideoStorage();expect((await VideoFile.findById(source._id))?.state).toBe('complete');
 await cancelVideoRender(viewer,company,run.id);await VideoProject.updateOne({_id:p._id},{$unset:{cleanupAt:1}});await cleanupVideoStorage();expect((await VideoFile.findById(source._id))?.state).toBe('deleted');
});
it('rejects output without playable-frame evidence and keeps failed verification uncompleted',async()=>{
 const{run,token}=await dispatched();await expect(videoRenderCallback(run.id,token,{action:'upload',size:2,sha256:'f'.repeat(64),technical:{width:0,height:360,duration:2,frameDecoded:true}})).rejects.toThrow();
 await videoRenderCallback(run.id,token,{action:'upload',size:2,sha256:'f'.repeat(64),technical:{width:640,height:360,duration:2,frameDecoded:true}});mocks.verify.mockRejectedValueOnce(Error('Bytes changed'));
 await expect(videoRenderCallback(run.id,token,{action:'complete'})).rejects.toThrow(/Bytes/);expect((await VideoRender.findById(run.id))?.status).toBe('running');expect((await VideoFile.findOne({kind:'render'}))?.state).toBe('pending');
});
it('fences a cancellation that arrives while output bytes are being verified',async()=>{
 const{run,token}=await dispatched();
 await videoRenderCallback(run.id,token,{action:'upload',size:2,sha256:'f'.repeat(64),technical:{width:640,height:360,duration:2,frameDecoded:true}});
 mocks.verify.mockImplementationOnce(async()=>{await cancelVideoRender(viewer,company,run.id);return {etag:'verified'};});
 await expect(videoRenderCallback(run.id,token,{action:'complete'})).rejects.toThrow(/cancelled/);
 expect((await VideoRender.findById(run.id))?.status).toBe('cancelled');
 expect((await VideoFile.findOne({kind:'render'}))?.state).toBe('pending');
 expect(mocks.request.mock.calls.some(([action])=>action==='promote')).toBe(false);
});
