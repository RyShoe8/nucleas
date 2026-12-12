import 'server-only';
import type {CompanyViewer} from '@/lib/companies/companyProfile';
import {VideoFile,VideoProject} from '@/lib/models/VideoStudio';
import {getVideoProject} from './projects';
import {videoStorage,videoUrl,verifyVideoObject} from './storage';
import {Types} from 'mongoose';
import {videoStorageLease} from './storageLease';
/** Copy only within one company. Each project owns its media and retention graph independently. */
export async function importVideoRender(viewer:CompanyViewer,companyId:string,projectId:string,fileId:string, sourceKind: "render" | "media" = "render"){
 const project=await getVideoProject(viewer,companyId,projectId),release=await videoStorageLease(project._id,viewer.organizationId,companyId);
 let client:Awaited<ReturnType<typeof videoStorage>>|undefined;
 try{
  client=await videoStorage(viewer.organizationId);
  const source=await VideoFile.findOne({_id:fileId,organizationId:viewer.organizationId,companyId,kind:sourceKind,state:'complete'}).lean();if(!source)throw Error('Choose a rendered asset from this company.');
  const existing=await VideoFile.findOne({projectId:project._id,importedFrom:source._id,state:'complete'}).lean();if(existing)return {id:String(existing._id)};
  const id=new Types.ObjectId(),target=await videoUrl(client,companyId,String(id),source.extension,true,source.size);
  const download=await fetch(await videoUrl(client,companyId,String(source._id),source.extension),{redirect:'error',signal:AbortSignal.timeout(240000)});if(!download.ok||!download.body)throw Error('Asset could not be read.');
  await VideoFile.create({_id:id,organizationId:viewer.organizationId,companyId,projectId:project._id,userId:viewer.userId,name:source.name,extension:source.extension,kind:'media',size:source.size,sha256:source.sha256,importedFrom:source._id,expiresAt:new Date(Date.now()+3600000)});
  const saved=await fetch(target,{method:'PUT',headers:{'Content-Type':'application/octet-stream','Content-Length':String(source.size)},body:download.body,duplex:'half',redirect:'error',signal:AbortSignal.timeout(240000)} as RequestInit);if(!saved.ok)throw Error('Asset import failed.');
  const verified=await verifyVideoObject(await videoUrl(client,companyId,String(id),source.extension,true),source.size,source.sha256,source.extension);
  await client.request('promote',{companyId,assetId:String(id),kind:'video',extension:source.extension,etag:verified.etag});
  await VideoFile.updateOne({_id:id},{$set:{state:'complete'},$unset:{expiresAt:1}});await VideoProject.updateOne({_id:project._id},{$addToSet:{mediaIds:id}});
  await client.request('remove-staging',{companyId,assetId:String(id),kind:'video',extension:source.extension}).catch(()=>{});return {id:String(id)};
 }finally{client?.destroy();await release();}
}
