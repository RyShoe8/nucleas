import 'server-only';
import {randomBytes} from 'node:crypto';
import {Types} from 'mongoose';
import {z} from 'zod';
import {VideoFile,VideoProject,VideoRender} from '@/lib/models/VideoStudio';
import {Job} from '@/lib/models/Job';
import {PublishItem,PublishDelivery} from '@/lib/models/Publishing';
import type {CompanyViewer} from '@/lib/companies/companyProfile';
import {videoScope,getVideoProject} from './projects';
import {jobDesignSchema} from '@/lib/jobs/schema';
import {askEngine} from '@/lib/ai/engine/ask';
import {companyBrief} from '@/lib/companies/teamConsult';
export async function prepareVideoPublishing(viewer:CompanyViewer,companyId:string,fileId:string,channels:unknown){
 const platforms=z.array(z.enum(['facebook','bluesky','reddit'])).min(1).max(3).parse(channels);
 const scope=await videoScope(viewer,companyId),file=await VideoFile.findOne({...scope,_id:fileId,kind:'render',state:'complete',approvedAt:{$exists:true}}).lean();if(!file)throw Error('Approve the rendered video before preparing publication.');
 const project=await getVideoProject(viewer,companyId,String(file.projectId));if(String(project.sourceId)!==String(file.sourceId))throw Error('Approve a preview of the current edit.');
 const design=jobDesignSchema.parse({skill:'social_publish',title:`Video · ${project.title}`.slice(0,120),category:'content',instructions:'Publish only this approved video after a person reviews the platform copy. This is a one-time delivery; never discover or schedule additional content.',fields:[{key:'post',label:'Post',type:'long_text',required:true}],delivery:{method:'nucleas',detail:'Approved video and editable platform posts'},schedule:{kind:'once'},recommendedCompletion:'review'});
 await Job.updateOne({_id:project._id,organizationId:viewer.organizationId},{$setOnInsert:{companyId,createdByUserId:viewer.userId,request:project.brief||design.instructions,teamRole:'video',status:'done',design,publishing:{source:{type:'video',projectId:String(project._id),noun:'approved video'},channels:platforms.map(platform=>({platform,mode:'manual'})),notifyUserIds:[viewer.userId]}}},{upsert:true});
 const item=await PublishItem.findOneAndUpdate({jobId:project._id,key:`video:${file._id}`},{$setOnInsert:{organizationId:viewer.organizationId,companyId,status:'processed',title:project.title,facts:{title:project.title,description:project.brief}}},{upsert:true,new:true});
 const context=await companyBrief(viewer,companyId);
 // A prepared post is outstanding work, even if it takes weeks to review.
 await Job.updateOne({_id:project._id,organizationId:viewer.organizationId},{$set:{status:'ready'},$unset:{completedAt:1,nextRunAt:1},$addToSet:{'publishing.channels':{$each:platforms.map(platform=>({platform,mode:'manual'}))}}});
 await PublishDelivery.updateMany({jobId:project._id,videoFileId:{$ne:file._id},status:'ready'},{$set:{status:'skipped',error:'Superseded by the current approved video.'}});
 const production=await VideoRender.findOne({outputFileId:file._id,organizationId:viewer.organizationId}).select('story quality').lean();
 try{for(const platform of new Set(platforms)){
  if(await PublishDelivery.exists({itemId:item._id,platform}))continue;
  const answer=await askEngine({organizationId:String(viewer.organizationId),userId:viewer.userId,need:'write',system:'Write a truthful platform post in the company approved Voice. No invented video scenes, facts, links or claims. Return only the post text. A human will edit and approve.',user:JSON.stringify({platform,title:project.title,brief:project.brief,story:production?.story,quality:production?.quality,context:context.slice(0,9000),limit:platform==='bluesky'?300:2000}),maxTokens:900,maxAttempts:2,attemptTimeoutMs:35000,validate:text=>Array.from(text).length>(platform==='bluesky'?300:2000)?'The post exceeds the platform limit.':null});
  if(!answer)throw Error('The caption writer could not finish. Existing prepared posts are retained.');
  if(platform==='bluesky'&&Array.from(answer.text).length>300)throw Error('The Bluesky caption needs shortening before it can be prepared.');
  await PublishDelivery.updateOne({itemId:item._id,platform},{$setOnInsert:{organizationId:viewer.organizationId,companyId,jobId:project._id,videoFileId:file._id,mode:'manual',status:'ready',title:project.title,body:answer.text,assets:[]}}, {upsert:true});
 }}finally{await finishVideoPublication(project._id,viewer.organizationId);}
 return {jobId:String(project._id),deliveries:await PublishDelivery.find({jobId:project._id,itemId:item._id}).lean()};
}
export async function finishVideoPublication(jobId:Types.ObjectId,organizationId:Types.ObjectId){
 const scope={jobId,organizationId};
 if(!await Job.exists({_id:jobId,organizationId,'publishing.source.type':'video'}))return;
 if(await PublishDelivery.exists({...scope,status:{$in:['ready','publishing','failed']}})){
  // Another reviewer may have finished older cards while new copy was being prepared.
  await Job.updateOne({_id:jobId,organizationId,status:'done'},{$set:{status:'ready'},$unset:{completedAt:1}});
  return;
 }
 await Job.updateOne({_id:jobId,organizationId,status:'ready'},{$set:{status:'done',completedAt:new Date()},$unset:{nextRunAt:1}});
}
export async function shareVideo(viewer:CompanyViewer,companyId:string,id:string,revoke=false){
 const scope=await videoScope(viewer,companyId);
 const file=await VideoFile.findOne({...scope,_id:id,kind:'render',state:'complete',approvedAt:{$exists:true}}).lean();if(!file)throw Error('Approve this video first.');
 if(revoke){await VideoFile.updateOne({_id:file._id},{$unset:{publicToken:1}});return {revoked:true};}
 const project=await VideoProject.findOne({...scope,_id:file.projectId}).lean();if(!project||String(project.sourceId)!==String(file.sourceId))throw Error('Share only the current approved edit.');
 await VideoFile.updateOne({_id:file._id,publicToken:{$exists:false}},{$set:{publicToken:randomBytes(32).toString('hex')}});
 const token=(await VideoFile.findById(file._id).select('publicToken').lean())!.publicToken;
 const url=`https://nucleas.app/api/public/videos/${token}`;return {url,embed:`<video controls playsinline preload="metadata" src="${url}"></video>`};
}
export async function videoPublishingFile(organizationId:Types.ObjectId,companyId:Types.ObjectId,id:Types.ObjectId){
 const file=await VideoFile.findOne({_id:id,organizationId,companyId,state:'complete',kind:'render',approvedAt:{$exists:true}}).lean();if(!file)throw Error('The video is unavailable or has not been approved.');
 const project=await VideoProject.findOne({_id:file.projectId,organizationId,companyId}).lean();if(!project||String(project.sourceId)!==String(file.sourceId))throw Error('This post points to an older edit. Prepare the current approved version.');
 const {videoStorage,videoUrl}=await import('./storage');const client=await videoStorage(organizationId);try{return {url:await videoUrl(client,String(companyId),String(file._id),file.extension),size:file.size};}finally{client.destroy();}
}
