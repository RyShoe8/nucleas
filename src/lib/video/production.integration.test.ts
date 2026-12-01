import {beforeAll,afterAll,beforeEach,afterEach,it,expect,vi} from 'vitest';
import mongoose,{Types} from 'mongoose';import {MongoMemoryServer} from 'mongodb-memory-server-core';
import {createHash} from 'node:crypto';
const mocks=vi.hoisted(()=>({ask:vi.fn(),request:vi.fn(),verify:vi.fn(),viewer:vi.fn()}));
vi.mock('@/lib/companies/companyProfile',()=>({getCompanyProfile:async()=>({id:'b'.repeat(24),domain:'company.com',websites:['company.com']}),loadCompanyViewer:mocks.viewer}));
vi.mock('@/lib/companies/teamAssignments',()=>({ensureTeamAssignment:vi.fn()}));
vi.mock('@/lib/companies/teamConsult',()=>({companyBrief:async()=> 'Approved brand Voice and factual company context.'}));
vi.mock('@/lib/ai/engine/ask',()=>({askEngine:mocks.ask}));
vi.mock('@/lib/ai/engine/select',()=>({readEngineSettings:async()=>({defaultCostLevel:'medium'})}));
vi.mock('./storage',()=>({videoStorage:async()=>({request:mocks.request,destroy(){}}),videoUrl:async()=> 'https://s3.rogly.net/playbound/nucleas/creative/staging/test.mp4',verifyVideoObject:mocks.verify}));
import {VideoProject,VideoFile,VideoRender} from '@/lib/models/VideoStudio';import {Job} from '@/lib/models/Job';import {PublishDelivery,PublishItem} from '@/lib/models/Publishing';
import {enqueueVideoRender,videoRenderManifest,videoRenderCallback,cancelVideoRender} from './background';import {productionCallback} from './production';import {prepareVideoPublishing,shareVideo,finishVideoPublication} from './delivery';
const viewer={userId:'a'.repeat(24),organizationId:new Types.ObjectId(),employeeId:null,role:'Administrator' as const},company='b'.repeat(24),token='c'.repeat(64),hash=createHash('sha256').update(token).digest('hex');
let db:MongoMemoryServer;
beforeAll(async()=>{db=await MongoMemoryServer.create();await mongoose.connect(db.getUri());});afterAll(async()=>{await mongoose.disconnect();await db.stop();});
beforeEach(async()=>{await Promise.all([VideoProject.deleteMany({}),VideoFile.deleteMany({}),VideoRender.deleteMany({}),Job.deleteMany({}),PublishDelivery.deleteMany({}),PublishItem.deleteMany({})]);vi.clearAllMocks();mocks.viewer.mockResolvedValue(viewer);mocks.request.mockResolvedValue({});vi.stubEnv('NUCLEAS_BROWSER_WORKER_URL','https://worker.example');vi.stubEnv('NUCLEAS_BROWSER_WORKER_SECRET','test');vi.stubGlobal('fetch',vi.fn().mockResolvedValue(Response.json({})));});afterEach(()=>{vi.unstubAllEnvs();vi.unstubAllGlobals();});
async function fixture(){const project=await VideoProject.create({organizationId:viewer.organizationId,companyId:company,userId:viewer.userId,title:'Product video',brief:'Demonstrate the product accurately',editor:'filmcraft'});const media=await VideoFile.create({organizationId:viewer.organizationId,companyId:company,projectId:project._id,userId:viewer.userId,name:'shot.mp4',extension:'mp4',kind:'media',state:'complete',sha256:'d'.repeat(64),size:3000});await VideoProject.updateOne({_id:project._id},{$set:{mediaIds:[media._id]}});const queued=await enqueueVideoRender(viewer,company,String(project._id),{duration:10,captions:false});await VideoRender.updateOne({_id:queued.id},{$set:{status:'running',tokenHash:hash,leaseUntil:new Date(Date.now()+600000)}});return {project,media,id:queued.id};}
it('runs saved plan → worker → review through the shared router and requires inspected output',async()=>{
 const f=await fixture(),evidence={id:String(f.media._id),duration:8,width:1280,height:720,frames:[],audio:'silent',transcript:[],warnings:[]};
 await productionCallback(f.id,token,{action:'analyze',data:evidence});
 const story={hook:'Try our product',closing:'See how it works',summary:'A product demonstration',cuts:[{mediaId:evidence.id,start:0,duration:6,reason:'Observed clip'}],captions:false,colour:'#009977',notes:[]};
 mocks.ask.mockImplementation(async(input)=>{const result=input.need==='plan'?{approach:'Show the product',workerBrief:'Use the six-second observed clip'}:input.need==='write'?story:{approved:true,feedback:'Supported by evidence'};const text=JSON.stringify(result);expect(input.validate(text)).toBeNull();input.onAttempt({model:input.need==='write'?'rogly':'paid',free:input.need==='write',costMicros:input.need==='write'?0:50});return {text};});
 await productionCallback(f.id,token,{action:'plan'});await productionCallback(f.id,token,{action:'plan'});await productionCallback(f.id,token,{action:'compose'});expect(await productionCallback(f.id,token,{action:'review'})).toEqual({story});
 expect(mocks.ask.mock.calls.map(c=>c[0].need)).toEqual(['plan','write','review']);expect(mocks.ask.mock.calls[1][0].user).toContain('workerBrief');expect((await VideoRender.findById(f.id))?.modelTrace).toHaveLength(3);
 await expect(videoRenderCallback(f.id,token,{action:'upload',size:10,sha256:'f'.repeat(64),technical:{width:1280,height:720,duration:10,frameDecoded:true}})).rejects.toThrow(/Save the reviewed edit/);
 await cancelVideoRender(viewer,company,f.id);await expect(productionCallback(f.id,token,{action:'plan'})).rejects.toThrow(/cancelled/);
});
it('rejects external capture domains and preserves source/tenant boundaries',async()=>{const f=await fixture();await cancelVideoRender(viewer,company,f.id);await expect(enqueueVideoRender(viewer,company,String(f.project._id),{captureUrls:['https://unrelated.com/']})).rejects.toThrow(/belong/);await expect(enqueueVideoRender(viewer,company,String(f.project._id),{captureUrls:['http://company.com/']})).rejects.toThrow();await expect(productionCallback(f.id,token,{action:'analyze',data:{}})).rejects.toThrow();});
it('recovers a saved edit after a lost callback without reapplying it',async()=>{const f=await fixture();const source=await VideoFile.create({organizationId:viewer.organizationId,companyId:company,projectId:f.project._id,userId:viewer.userId,name:'edit.fcproj',extension:'fcproj',kind:'source',state:'complete',size:1000,sha256:'e'.repeat(64)});await VideoProject.updateOne({_id:f.project._id},{$set:{sourceId:source._id,revision:1}});await VideoRender.updateOne({_id:f.id},{$set:{sourceUploadId:source._id}});const manifest=await videoRenderManifest(f.id,token);expect(manifest.editSaved).toBe(true);expect(manifest.source?.id).toBe(String(source._id));expect((await VideoRender.findById(f.id))?.revision).toBe(1);});
it('prepares one copy per platform, never publishes, and only exposes explicitly shared approved output',async()=>{
 const f=await fixture();const sourceId=new Types.ObjectId();await VideoProject.updateOne({_id:f.project._id},{$set:{sourceId}});
 const file=await VideoFile.create({organizationId:viewer.organizationId,companyId:company,projectId:f.project._id,userId:viewer.userId,name:'approved.mp4',extension:'mp4',kind:'render',state:'complete',size:1000,sha256:'e'.repeat(64),sourceId});
 await expect(prepareVideoPublishing(viewer,company,String(file._id),['facebook'])).rejects.toThrow(/Approve/);
 await VideoFile.updateOne({_id:file._id},{$set:{approvedAt:new Date()}});mocks.ask.mockResolvedValue({text:'See our product in action.'});
 await prepareVideoPublishing(viewer,company,String(file._id),['facebook','reddit']);await prepareVideoPublishing(viewer,company,String(file._id),['facebook','reddit']);
 expect(await PublishDelivery.countDocuments()).toBe(2);expect(await PublishDelivery.countDocuments({status:'posted'})).toBe(0);expect((await Job.findById(f.project._id))?.publishing.source.type).toBe('video');expect(fetch).not.toHaveBeenCalled();
 expect((await Job.findById(f.project._id))?.status).toBe('ready');
 await Job.updateOne({_id:f.project._id},{$set:{status:'done',completedAt:new Date()}});
 await finishVideoPublication(f.project._id,viewer.organizationId);expect((await Job.findById(f.project._id))?.status).toBe('ready');
 await PublishDelivery.updateMany({platform:'facebook'},{$set:{status:'posted'}});await finishVideoPublication(f.project._id,viewer.organizationId);expect((await Job.findById(f.project._id))?.status).toBe('ready');
 await PublishDelivery.updateMany({platform:'reddit'},{$set:{status:'skipped'}});await finishVideoPublication(f.project._id,viewer.organizationId);expect((await Job.findById(f.project._id))?.status).toBe('done');
 const first=await shareVideo(viewer,company,String(file._id));expect((await shareVideo(viewer,company,String(file._id))).url).toBe(first.url);
 await VideoProject.updateOne({_id:f.project._id},{$set:{sourceId:new Types.ObjectId()}});await shareVideo(viewer,company,String(file._id),true);expect((await VideoFile.findById(file._id))?.publicToken).toBeUndefined();await expect(shareVideo(viewer,company,String(file._id))).rejects.toThrow(/current/);
});
it('reuses an upload after a lost response and recovers a completed capture without recording again',async()=>{
 const f=await fixture();await VideoRender.updateOne({_id:f.id},{$set:{'options.captureUrls':['https://company.com/product']}});
 const data={size:1000,sha256:'e'.repeat(64)};
 const first=await productionCallback(f.id,token,{action:'capture-upload',data});const second=await productionCallback(f.id,token,{action:'capture-upload',data});
 expect(second).toEqual(first);expect(await VideoFile.countDocuments({kind:'media'})).toBe(2);
 const captured=(await VideoRender.findById(f.id))!.captureFileId;await VideoFile.updateOne({_id:captured},{$set:{state:'complete'}});await VideoProject.updateOne({_id:f.project._id},{$addToSet:{mediaIds:captured}});
 const manifest=await videoRenderManifest(f.id,token);expect(manifest.capture).toBeUndefined();expect(manifest.media).toHaveLength(2);expect(manifest.media.find(m=>m.id===String(captured))?.silent).toBe(true);
});
it('rejects missing speech evidence before spending on a plan',async()=>{
 const f=await fixture();
 await VideoRender.updateOne({_id:f.id},{$set:{'options.captions':true,evidence:[{id:String(f.media._id),audio:'unavailable'}]}});
 await expect(productionCallback(f.id,token,{action:'plan'})).rejects.toThrow(/Audio analysis/);expect(mocks.ask).not.toHaveBeenCalled();
});
