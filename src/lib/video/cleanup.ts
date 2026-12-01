import 'server-only';
import {VideoProject,VideoFile} from '@/lib/models/VideoStudio';
import {videoStorage} from './storage';
import {disposableVideoFiles,type RetentionFile} from './retention';
import {videoStorageLease} from './storageLease';
import {activeVideoSources} from './background';
import {activeAudioSources} from './audioGeneration';
const reference=(f:{_id:unknown;kind:string;createdAt:Date;state:string;approvedAt?:Date|null;expiresAt?:Date|null;sourceId?:unknown;mediaIds:unknown[]}):RetentionFile=>({id:String(f._id),kind:f.kind,createdAt:f.createdAt,state:f.state,approvedAt:f.approvedAt,expiresAt:f.expiresAt,sourceId:f.sourceId?String(f.sourceId):undefined,mediaIds:f.mediaIds.map(String)});
export async function cleanupVideoStorage(now=new Date()){
  const summary={projects:0,deleted:0,bytesFreed:0,failed:0};
  // A bounded daily sweep; oldest checked first so every project gets a turn.
  const projects=await VideoProject.find({$or:[{cleanupAt:{$exists:false}},{cleanupAt:{$lt:new Date(now.getTime()-86400000)}}]}).sort({cleanupAt:1}).limit(20).lean();
  for(const project of projects){
    summary.projects++;const scope={organizationId:project.organizationId,companyId:project.companyId,projectId:project._id};let client;let unlock:(()=>Promise<void>)|undefined;
    try{
      unlock=await videoStorageLease(project._id,project.organizationId,project.companyId);
      const pinned=[...await activeVideoSources(project._id),...await activeAudioSources(project._id)];
      const files=await VideoFile.find({...scope,state:{$ne:'deleted'}}).lean();
      const candidates=disposableVideoFiles(files.map(reference),{sourceId:project.sourceId?String(project.sourceId):undefined,mediaIds:[...project.mediaIds.map(String),...pinned]},now);
      for(const id of candidates.slice(0,40)){
        const file=await VideoFile.findOneAndUpdate({...scope,_id:id,state:{$ne:'deleted'},approvedAt:{$exists:false}},{$set:{state:'deleting'}}).lean();
        if(!file)continue;
        // Fresh graph check after claiming, including uploads in flight. API reads/approvals refuse deleting files.
        const [latest,all]=await Promise.all([VideoProject.findById(project._id).lean(),VideoFile.find({...scope,state:{$ne:'deleted'}}).lean()]);
        if(!latest||!disposableVideoFiles(all.map(f=>reference(String(f._id)===id?file:f)),{sourceId:latest.sourceId?String(latest.sourceId):undefined,mediaIds:[...latest.mediaIds.map(String),...pinned]},now).includes(id)){
          await VideoFile.updateOne({...scope,_id:id,state:'deleting'},{$set:{state:file.state}});continue;
        }
        client??=await videoStorage(project.organizationId);
        await client.request('remove-video',{companyId:String(project.companyId),assetId:id,kind:'video',extension:file.extension});
        await client.request('remove-staging',{companyId:String(project.companyId),assetId:id,kind:'video',extension:file.extension});
        await VideoFile.updateOne({...scope,_id:id,state:'deleting'},{$set:{state:'deleted',deletedAt:now,deleteReason:'Expired unapproved intermediate or unreferenced source'}});
        summary.deleted++;summary.bytesFreed+=file.size;
      }
      await VideoProject.updateOne({_id:project._id},{$set:{cleanupAt:now}});
    }catch{summary.failed++;}finally{client?.destroy();await unlock?.();}
  }
  return summary;
}
