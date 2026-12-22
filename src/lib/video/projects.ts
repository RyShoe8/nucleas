import 'server-only';
import { Types } from 'mongoose';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import Asset from '@/lib/models/Asset';
import { VideoFile,VideoProject,VideoRender } from '@/lib/models/VideoStudio';
import { getCompanyProfile,type CompanyViewer } from '@/lib/companies/companyProfile';
import { ensureTeamAssignment } from '@/lib/companies/teamAssignments';
import { editorSchema, titleSchema, videoExtension, MAX_VIDEO_BYTES, validateVideoEdits, VIDEO_COMMANDS, reviewSchema } from './contracts';
import { videoStorage,videoUrl,verifyVideoObject } from './storage';
import {videoStorageLease} from './storageLease';
import { objectIdSchema } from '@nucleas/ai-contracts';
const VIDEO_TAG='nucleas:video';
export async function videoScope(viewer:CompanyViewer,companyId:string){
  if(!(await getCompanyProfile(viewer,companyId)))throw Error('Company not found.');
  return {organizationId:viewer.organizationId,companyId:new Types.ObjectId(companyId)};
}
export async function getVideoProject(viewer:CompanyViewer,companyId:string,id:string){
  const scope=await videoScope(viewer,companyId);objectIdSchema.parse(id);
  const project=await VideoProject.findOne({...scope,_id:id}).select('-storageLease -storageLeaseUntil').lean();if(!project)throw Error('Video project not found.');return project;
}
export async function listStudioProjects(viewer:CompanyViewer,companyId:string,studio:'audio'|'video'){
  const scope=await videoScope(viewer,companyId);
  // Existing records predate the optional studio field and remain video projects.
  return VideoProject.find({...scope,...(studio==='audio'?{studio:'audio'}:{studio:{$ne:'audio'}})})
    .select('title editor studio brief revision sourceId updatedAt').sort({updatedAt:-1}).limit(100).lean();
}
export async function createVideoProject(viewer:CompanyViewer,companyId:string,input:unknown){
  const scope=await videoScope(viewer,companyId);
  const data=z.object({title:titleSchema,editor:editorSchema,brief:z.string().max(6000).default(''),studio:z.enum(['video','audio']).default('video')}).strict().parse(input);
  const id=new Types.ObjectId();
  await VideoProject.create({_id:id,...scope,userId:viewer.userId,...data});
  try{await Asset.create({_id:id,name:data.title,type:'file',category:data.studio==='audio'?'Audio':'Video',tags:[data.studio==='audio'?'nucleas:audio':VIDEO_TAG],linkedClientId:companyId,userId:viewer.userId,description:data.brief,fileUrl:`/api/os/video-projects?companyId=${companyId}&id=${id}${data.studio==='audio'?'&studio=audio':''}`});}
  catch(error){await VideoProject.deleteOne({_id:id,...scope});throw error;}
  await ensureTeamAssignment(viewer.organizationId,companyId,'video',viewer.userId);
  return {id:String(id)};
}
const startSchema=z.object({projectId:objectIdSchema,name:z.string().min(1).max(180),kind:z.enum(['media','source','render']),size:z.number().int().min(1).max(MAX_VIDEO_BYTES),sha256:z.string().regex(/^[a-f0-9]{64}$/),revision:z.number().int().min(0)}).strict();
export async function startVideoUpload(viewer:CompanyViewer,companyId:string,input:unknown){
  const data=startSchema.parse(input),project=await getVideoProject(viewer,companyId,data.projectId),extension=videoExtension(data.name);
  if(project.revision!==data.revision)throw Error('This project has a newer version. Reopen it before saving.');
  if(data.kind==='source'&&extension!==(project.editor==='filmcraft'?'fcproj':'ecproj'))throw Error('Wrong editor project format.');
  if(data.kind!=='source'&&['fcproj','ecproj'].includes(extension))throw Error('Save editor files as project versions.');
  if(data.kind==='source'&&data.size>8*1024*1024)throw Error('Project metadata exceeds 8 MB.');
  if(data.kind==='render'&&(!project.sourceId||!['mp4','webm','mov','gif','png','jpg','wav'].includes(extension)))throw Error('Save the editable version before exporting its preview.');
  const scope={organizationId:viewer.organizationId,companyId,projectId:project._id,userId:viewer.userId};
  if(await VideoFile.countDocuments({...scope,state:{$ne:'complete'},expiresAt:{$gt:new Date()}})>=12)throw Error('Finish existing uploads before adding more.');
  const client=await videoStorage(viewer.organizationId);
  try{const id=new Types.ObjectId(),url=await videoUrl(client,companyId,String(id),extension,true,data.size);
    await VideoFile.create({_id:id,...scope,name:data.name,extension,kind:data.kind,size:data.size,sha256:data.sha256,revision:data.revision,sourceId:data.kind==='render'?project.sourceId:undefined,mediaIds:data.kind==='source'?project.mediaIds:[],expiresAt:new Date(Date.now()+3600000)});
    return {id:String(id),url};
  }finally{client.destroy();}
}
export async function completeVideoUpload(viewer:CompanyViewer,companyId:string,id:string,beforeCommit?:()=>Promise<unknown>){
  const scope={...await videoScope(viewer,companyId),_id:objectIdSchema.parse(id),userId:viewer.userId};
  const completed=await VideoFile.findOne({...scope,state:'complete'}).lean();if(completed)return {id,revision:completed.revision};
  const lease=randomUUID();
  const row=await VideoFile.findOneAndUpdate({...scope,expiresAt:{$gt:new Date()},$or:[{state:'pending'},{state:'verifying',updatedAt:{$lt:new Date(Date.now()-300000)}}]},{$set:{state:'verifying',lease}},{new:true}).lean();
  if(!row)throw Error('Upload is unavailable, expired or being verified.');
  let client:Awaited<ReturnType<typeof videoStorage>>|undefined,unlock:(()=>Promise<void>)|undefined;
  try{
    unlock=await videoStorageLease(row.projectId,viewer.organizationId,companyId);
    client=await videoStorage(viewer.organizationId);
    const url=await videoUrl(client,companyId,id,row.extension,true);
    const verified=await verifyVideoObject(url,row.size,row.sha256,row.extension);
    const refs=verified.mediaIds??[];
    if(row.kind==='source'){
      const available=await VideoFile.countDocuments({organizationId:viewer.organizationId,companyId,projectId:row.projectId,_id:{$in:refs},kind:'media',state:'complete'});
      if(available!==refs.length)throw Error('This project references missing media. Import its source files through Video Studio first.');
      await VideoFile.updateOne({...scope,lease},{$set:{mediaIds:refs}});
    }
    await beforeCommit?.();
    await client.request('promote',{companyId,assetId:id,kind:'video',extension:row.extension,etag:verified.etag});
    const projectScope={organizationId:viewer.organizationId,companyId,_id:row.projectId};
    let revision=row.revision??0;
    if(row.kind==='source'){
      // The source id makes a retry after a partial database outage idempotent.
      const previous=await VideoProject.findOne(projectScope).select('sourceId revision').lean();
      if(String(previous?.sourceId)===id)revision=previous!.revision;
      else{
        const updated=await VideoProject.findOneAndUpdate({...projectScope,revision:row.revision},{$set:{sourceId:row._id,mediaIds:refs,inspection:''},$inc:{revision:1},$unset:{proposal:1}},{new:true}).lean();
        if(!updated)throw Error('A newer version was saved elsewhere. Your upload is retained; reopen the latest version before applying edits.');
        revision=updated.revision;
      }
    }else if(row.kind==='media')await VideoProject.updateOne(projectScope,{$addToSet:{mediaIds:row._id}});
    await VideoFile.updateOne({...scope,lease},{$set:{state:'complete',revision},$unset:{expiresAt:1,lease:1}});
    await client.request('remove-staging',{companyId,assetId:id,kind:'video',extension:row.extension}).catch(()=>{});
    return {id,revision};
  }catch(error){await VideoFile.updateOne({...scope,lease},{$set:{state:'pending'},$unset:{lease:1}});throw error;}finally{client?.destroy();await unlock?.();}
}
export async function getVideoFileUrl(viewer:CompanyViewer,companyId:string,id:string){
  const scope=await videoScope(viewer,companyId);
  const row=await VideoFile.findOne({...scope,_id:objectIdSchema.parse(id),state:'complete'}).lean();if(!row)throw Error('Video file not found.');
  const client=await videoStorage(viewer.organizationId);try{return {url:await videoUrl(client,companyId,id,row.extension),name:row.name,virtualName:`${id}.${row.extension}`,size:row.size,sha256:row.sha256};}finally{client.destroy();}
}
export async function inspectVideoProject(viewer:CompanyViewer,companyId:string,id:string){
  const project=await getVideoProject(viewer,companyId,id);
  const files=await VideoFile.find({organizationId:viewer.organizationId,companyId,projectId:id,state:'complete'}).select('name kind extension size sha256 revision sourceId mediaIds approvedBy approvedAt checks createdAt generatedAudio').sort({createdAt:-1}).limit(200).lean();
  const renders=await VideoRender.find({organizationId:viewer.organizationId,companyId,projectId:id}).select('status mode progress error revision sourceId outputFileId technical quality story modelTrace createdAt updatedAt').sort({createdAt:-1}).limit(12).lean();
  return {project,files,renders};
}
export async function proposeVideoEdits(viewer:CompanyViewer,companyId:string,id:string,input:unknown){
  const p=await getVideoProject(viewer,companyId,id);
  const data=z.object({revision:z.number().int(),summary:z.string().min(1).max(2000),operations:z.unknown()}).strict().parse(input);
  if(!p.inspection)throw Error('Open this project in Video Studio and inspect the actual timeline first. Do not guess clip or layer IDs.');
  const operations=validateVideoEdits(p.editor,data.operations);
  const result=await VideoProject.updateOne({_id:id,organizationId:viewer.organizationId,companyId,revision:data.revision},{$set:{proposal:{id:randomUUID(),revision:data.revision,summary:data.summary,operations,createdBy:viewer.userId,createdAt:new Date()}}});
  if(!result.matchedCount)throw Error('The project changed. Inspect it again before proposing an edit.');
  return {proposed:true,executed:false,message:'The edit is ready to apply in Video Studio. Nothing has been rendered or published.'};
}
export async function approveVideoRender(viewer:CompanyViewer,companyId:string,id:string,input:unknown){
  const scope=await videoScope(viewer,companyId),checks=reviewSchema.parse(input);
  const file=await VideoFile.findOne({...scope,_id:objectIdSchema.parse(id),kind:'render',state:'complete'}).lean();if(!file)throw Error('Rendered preview not found.');
  const project=await getVideoProject(viewer,companyId,String(file.projectId));
  if(String(project.sourceId)!==String(file.sourceId))throw Error('This preview belongs to an older edit. Export and review the current version.');
  const updated=await VideoFile.updateOne({...scope,_id:id,state:'complete'},{$set:{checks,approvedBy:viewer.userId,approvedAt:new Date()}});
  if(!updated.matchedCount)throw Error('This preview is no longer available.');
  if(project.launchPromo?.jobId && file.extension==='mp4'){
    const {PublishDelivery}=await import('@/lib/models/Publishing');
    await PublishDelivery.updateMany({organizationId:viewer.organizationId,companyId,jobId:project.launchPromo.jobId,link:project.launchPromo.gameUrl,status:'ready'},{$set:{videoFileId:file._id}});
  }
  return {approved:true,published:false};
}
/** Shared Ask/employee tool: current metadata + bounded proposals, never fabricated render receipts. */
export async function companyVideo(viewer:CompanyViewer,companyId:string,input:{projectId?:string;create?:unknown;proposal?:unknown;renderSaved?:boolean;production?:unknown;audio?:unknown;cancelRenderId?:string;prepareFileId?:string;channels?:unknown}){
  if(input.cancelRenderId){const {cancelVideoRender}=await import('./background');return cancelVideoRender(viewer,companyId,input.cancelRenderId);}
  if(input.create)return createVideoProject(viewer,companyId,input.create);
  if(input.prepareFileId){const {prepareVideoPublishing}=await import('./delivery');return prepareVideoPublishing(viewer,companyId,input.prepareFileId,input.channels);}
  if(!input.projectId){const scope=await videoScope(viewer,companyId);return {projects:await VideoProject.find(scope).select('title editor brief revision sourceId updatedAt').sort({updatedAt:-1}).limit(40).lean()};}
  if(input.audio){const {enqueueAudio,dispatchCreativeWork}=await import('./audioGeneration');const queued=await enqueueAudio(viewer,companyId,input.projectId,input.audio);await dispatchCreativeWork();return {...queued,completed:false,message:'Audio queued. Listen and edit the generated take in Video Studio before adding it to the video.'};}
  if(input.proposal)return proposeVideoEdits(viewer,companyId,input.projectId,input.proposal);
  if(input.renderSaved||input.production){const {enqueueVideoRender}=await import('./background');const {dispatchCreativeWork}=await import('./audioGeneration');const queued=await enqueueVideoRender(viewer,companyId,input.projectId,input.production);await dispatchCreativeWork();return {...queued,completed:false,message:'The production is queued on the background worker. Inspect later for its completion receipt. A person reviews the output and chooses whether to publish.'};}
  const result=await inspectVideoProject(viewer,companyId,input.projectId);
  const {listAudio}=await import('./audioGeneration');
  return {...result,audioRuns:await listAudio(viewer,companyId,input.projectId),allowedCommands:VIDEO_COMMANDS[result.project.editor],execution:'Apply proposals in Video Studio and save the editable version. Background rendering can then continue on the browser worker while the studio is closed. Only completed render receipts prove an export; human approval remains separate.'};
}
