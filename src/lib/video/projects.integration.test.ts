import {beforeAll,afterAll,beforeEach,describe,it,expect,vi} from 'vitest';
import mongoose,{Types} from 'mongoose';
import {MongoMemoryServer} from 'mongodb-memory-server-core';
const mocks=vi.hoisted(()=>({request:vi.fn(),verify:vi.fn(),company:vi.fn()}));
vi.mock('@/lib/companies/companyProfile',()=>({getCompanyProfile:mocks.company}));
vi.mock('@/lib/companies/teamAssignments',()=>({ensureTeamAssignment:vi.fn()}));
vi.mock('./storage',()=>({videoStorage:async()=>({request:mocks.request,destroy(){}}),videoUrl:async()=> 'https://s3.rogly.net/synthetic',verifyVideoObject:mocks.verify}));
import {VideoProject,VideoFile} from '@/lib/models/VideoStudio';
import Asset from '@/lib/models/Asset';
import {createVideoProject,startVideoUpload,completeVideoUpload,approveVideoRender,getVideoFileUrl,proposeVideoEdits,listStudioProjects} from './projects';
import {editorForAsset} from '@/lib/creative/editors';
import {cleanupVideoStorage} from './cleanup';
import {videoStorageLease} from './storageLease';
let db:MongoMemoryServer;const viewer={userId:'a'.repeat(24),organizationId:new Types.ObjectId(),employeeId:null,role:'Administrator' as const},company='b'.repeat(24);
beforeAll(async()=>{db=await MongoMemoryServer.create();await mongoose.connect(db.getUri());});afterAll(async()=>{await mongoose.disconnect();await db.stop();});
beforeEach(async()=>{await Promise.all([VideoProject.deleteMany({}),VideoFile.deleteMany({}),Asset.deleteMany({})]);vi.clearAllMocks();mocks.company.mockResolvedValue({id:company});mocks.request.mockResolvedValue({completed:true});mocks.verify.mockResolvedValue({etag:'verified',mediaIds:[]});});
async function project(){return createVideoProject(viewer,company,{title:'Sample video',editor:'filmcraft',brief:'Use real footage'});}
const upload=(projectId:string,kind='source',revision=0)=>({projectId,name:kind==='source'?'edit.fcproj':'preview.mp4',kind,size:2000,sha256:'e'.repeat(64),revision});
describe('private editable video workflow',()=>{
  it('opens canonical audio assets directly, separates lists and preserves legacy video projects',async()=>{
    const audio=await createVideoProject(viewer,company,{title:'Welcome narration',editor:'filmcraft',studio:'audio'});
    const legacy=await project();await VideoProject.updateOne({_id:legacy.id},{$unset:{studio:1}});
    const asset=await Asset.findById(audio.id).lean();
    expect(asset).toMatchObject({category:'Audio',tags:['nucleas:audio']});expect(String(asset!.linkedClientId)).toBe(company);
    expect(editorForAsset({id:audio.id,url:asset!.fileUrl},company)).toEqual({moduleId:'audio',payload:{companyId:company,projectId:audio.id}});
    expect(editorForAsset({id:audio.id,url:asset!.fileUrl},'c'.repeat(24))).toBeNull();
    expect((await listStudioProjects(viewer,company,'audio')).map(p=>String(p._id))).toEqual([audio.id]);
    expect((await listStudioProjects(viewer,company,'video')).map(p=>String(p._id))).toEqual([legacy.id]);
    expect(await listStudioProjects({...viewer,organizationId:new Types.ObjectId()},company,'audio')).toEqual([]);
    expect(await listStudioProjects(viewer,'c'.repeat(24),'audio')).toEqual([]);
    const media=await startVideoUpload(viewer,company,{...upload(audio.id,'media'),name:'edited.wav'});
    await completeVideoUpload(viewer,company,media.id);
    expect((await VideoProject.findById(audio.id))?.mediaIds.map(String)).toContain(media.id);
    mocks.company.mockResolvedValue(null);
    await expect(listStudioProjects(viewer,company,'audio')).rejects.toThrow(/Company not found/);
  });
  it('does not delete bytes while a save is changing the reference graph',async()=>{
    const p=await project(),release=await videoStorageLease(p.id,viewer.organizationId,company);
    const old=new Date(Date.now()-90*86400000);
    await VideoFile.create({organizationId:viewer.organizationId,companyId:company,projectId:p.id,userId:viewer.userId,name:'unused.mp4',extension:'mp4',kind:'media',size:12,sha256:'a'.repeat(64),state:'complete',createdAt:old});
    expect(await cleanupVideoStorage()).toMatchObject({deleted:0});expect(mocks.request).not.toHaveBeenCalled();
    await release();expect(await cleanupVideoStorage()).toMatchObject({deleted:1});
  });
  it('keeps the canonical Asset, saves versions idempotently and preserves the previous edit',async()=>{
    const p=await project();const first=await startVideoUpload(viewer,company,upload(p.id));
    expect(await completeVideoUpload(viewer,company,first.id)).toMatchObject({revision:1});
    await completeVideoUpload(viewer,company,first.id);expect(mocks.verify).toHaveBeenCalledOnce();
    const next=await startVideoUpload(viewer,company,upload(p.id,'source',1));await completeVideoUpload(viewer,company,next.id);
    expect(await VideoFile.countDocuments({state:'complete',kind:'source'})).toBe(2);expect(await Asset.countDocuments({_id:p.id})).toBe(1);
    expect((await VideoProject.findById(p.id))?.revision).toBe(2);
  });
  it('rejects cross-company/tenant/user completion and stale saves before storage mutation',async()=>{
    const p=await project(),f=await startVideoUpload(viewer,company,upload(p.id));
    for(const other of [{...viewer,userId:'d'.repeat(24)},{...viewer,organizationId:new Types.ObjectId()}])await expect(completeVideoUpload(other,company,f.id)).rejects.toThrow();
    await expect(completeVideoUpload(viewer,'c'.repeat(24),f.id)).rejects.toThrow();expect(mocks.verify).not.toHaveBeenCalled();
    await completeVideoUpload(viewer,company,f.id);await expect(startVideoUpload(viewer,company,upload(p.id))).rejects.toThrow(/newer/);
    await expect(getVideoFileUrl(viewer,'c'.repeat(24),f.id)).rejects.toThrow();
  });
  it('cannot approve a missing, unchecked or superseded render',async()=>{
    const p=await project(),f=await startVideoUpload(viewer,company,upload(p.id));await completeVideoUpload(viewer,company,f.id);
    const render=await startVideoUpload(viewer,company,upload(p.id,'render',1));await completeVideoUpload(viewer,company,render.id);
    await expect(approveVideoRender(viewer,company,render.id,{})).rejects.toThrow();
    const checks={visual:true,audio:true,captions:true,rights:true,brand:true};expect(await approveVideoRender(viewer,company,render.id,checks)).toEqual({approved:true,published:false});
    const next=await startVideoUpload(viewer,company,upload(p.id,'source',1));await completeVideoUpload(viewer,company,next.id);
    await expect(approveVideoRender(viewer,company,render.id,checks)).rejects.toThrow(/older edit/);
  });
  it('records only proposed edits and requires observed current state',async()=>{
    const p=await project(),proposal={revision:0,summary:'Add a readable opener',operations:[{command:'graphics.newText',params:{text:'Play tonight'},reason:'Introduce the video'}]};
    await expect(proposeVideoEdits(viewer,company,p.id,proposal)).rejects.toThrow(/inspect/i);
    await VideoProject.updateOne({_id:p.id},{$set:{inspection:'Observed actual sequence'}});
    expect(await proposeVideoEdits(viewer,company,p.id,proposal)).toMatchObject({proposed:true,executed:false});
    await expect(proposeVideoEdits(viewer,company,p.id,{...proposal,revision:1})).rejects.toThrow(/changed/);
  });
  it('fails missing media references and failed verification without marking bytes saved',async()=>{
    const p=await project(),f=await startVideoUpload(viewer,company,upload(p.id));mocks.verify.mockResolvedValueOnce({etag:'verified',mediaIds:['f'.repeat(24)]});
    await expect(completeVideoUpload(viewer,company,f.id)).rejects.toThrow(/missing media/);expect(mocks.request).not.toHaveBeenCalled();
    mocks.verify.mockRejectedValueOnce(Error('hash mismatch'));await expect(completeVideoUpload(viewer,company,f.id)).rejects.toThrow(/hash/);
    expect((await VideoFile.findById(f.id))?.state).toBe('pending');
  });
  it('reclaims expired orphan bytes, retains metadata receipts, and retries failed storage deletion',async()=>{
    const p=await project(),now=new Date(),old=new Date(now.getTime()-90*86400000);
    const file=await VideoFile.create({organizationId:viewer.organizationId,companyId:company,projectId:p.id,userId:viewer.userId,name:'unused.mp4',extension:'mp4',kind:'media',size:1234,sha256:'a'.repeat(64),state:'complete',createdAt:old});
    mocks.request.mockRejectedValueOnce(Error('offline'));
    expect((await cleanupVideoStorage(now)).failed).toBe(1);expect((await VideoFile.findById(file._id))?.state).toBe('deleting');
    expect(await cleanupVideoStorage(now)).toMatchObject({deleted:1,bytesFreed:1234});expect((await VideoFile.findById(file._id))?.state).toBe('deleted');
    expect(mocks.request).toHaveBeenCalledWith('remove-video',expect.objectContaining({assetId:String(file._id),kind:'video'}));
  });
});
