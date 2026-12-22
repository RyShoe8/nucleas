import 'server-only';
import { randomUUID } from 'node:crypto';
import {Types} from 'mongoose';
import {z} from 'zod';
import {getCompanyProfile,type CompanyViewer} from '@/lib/companies/companyProfile';
import {ThreeDProject,ThreeDFile} from '@/lib/models/ThreeDProject';
import Asset from '@/lib/models/Asset';
import {openCreativeStorage,creativeUrl,CREATIVE_PREFIX,type CreativeStorageClient} from '@/lib/storage/roglyCreative';
import {validateGlb,MAX_MODEL_BYTES} from '../../../public/three-d/validate.mjs';
import { sha256Hex } from '@/lib/security/sha256';
import { objectIdSchema } from '@nucleas/ai-contracts';
export async function threeDScope(viewer:CompanyViewer,companyId:string){
    objectIdSchema.parse(companyId);if(!await getCompanyProfile(viewer,companyId))throw Error('Company not found.');
    return {organizationId:viewer.organizationId,companyId:new Types.ObjectId(companyId)};
}
async function storage(viewer:CompanyViewer){const c=await openCreativeStorage(viewer.organizationId);if(!c)throw Error('Creative storage is not connected.');return c;}
function input(companyId:string,id:string){return {companyId,assetId:id,kind:'three-d',extension:'glb'};}
async function signed(client:CreativeStorageClient,companyId:string,id:string,staging=false,size?:number){
    const key=staging?`${CREATIVE_PREFIX}staging/${client.organizationId}/${companyId}/${id}.glb`:`${CREATIVE_PREFIX}organizations/${client.organizationId}/companies/${companyId}/three-d/${id}/source.glb`;
    return creativeUrl((await client.request(size===undefined?'download':'upload',{...input(companyId,id),staging,...(size===undefined?{}:{size})})).url,key);
}
export async function createThreeDProject(viewer:CompanyViewer,companyId:string,title:unknown){
    const scope=await threeDScope(viewer,companyId),name=z.string().trim().min(1).max(180).parse(title),id=new Types.ObjectId();
    await ThreeDProject.create({_id:id,...scope,title:name,userId:viewer.userId});
    try{await Asset.create({_id:id,name,type:'file',category:'3D',tags:['nucleas:three-d'],linkedClientId:companyId,userId:viewer.userId,fileUrl:`/api/os/three-d/projects?companyId=${companyId}&id=${id}`});}
    catch(e){await ThreeDProject.deleteOne({_id:id,...scope});throw e;}
    return {id:String(id),revision:0};
}
export async function startThreeDUpload(viewer:CompanyViewer,companyId:string,data:unknown){
    const value=z.object({projectId:objectIdSchema,revision:z.number().int().min(0),size:z.number().int().min(20).max(MAX_MODEL_BYTES),sha256:z.string().regex(/^[a-f0-9]{64}$/)}).strict().parse(data);
    const scope=await threeDScope(viewer,companyId);
    if(!await ThreeDProject.exists({...scope,_id:value.projectId,revision:value.revision}))throw Error('The project changed. Reopen the latest version.');
    if(await ThreeDFile.countDocuments({...scope,userId:viewer.userId,state:{$ne:'complete'},expiresAt:{$gt:new Date()}})>=6)throw Error('Finish existing uploads first.');
    const client=await storage(viewer);try{const id=new Types.ObjectId(),url=await signed(client,companyId,String(id),true,value.size);
        await ThreeDFile.create({_id:id,...scope,...value,userId:viewer.userId,expiresAt:new Date(Date.now()+3600000)});return {id:String(id),url};
    }finally{client.destroy();}
}
export async function completeThreeDUpload(viewer:CompanyViewer,companyId:string,id:string){
    const scope={...await threeDScope(viewer,companyId),_id:objectIdSchema.parse(id),userId:viewer.userId};
    const done=await ThreeDFile.findOne({...scope,state:'complete'}).lean();if(done)return {id,revision:done.revision+1};
    const lease=randomUUID();
    const row=await ThreeDFile.findOneAndUpdate({...scope,expiresAt:{$gt:new Date()},$or:[{state:'pending'},{state:'verifying',updatedAt:{$lt:new Date(Date.now()-300000)}}]},{$set:{state:'verifying',lease}},{new:true}).lean();
    if(!row)throw Error('Upload expired or verification is already running.');
    let client:CreativeStorageClient|undefined;
    try{client=await storage(viewer);const url=await signed(client,companyId,id,true);
        const response=await fetch(url,{redirect:'error',cache:'no-store',signal:AbortSignal.timeout(90000)});
        if(!response.ok||!response.body)throw Error('Could not read the upload.');
        const reader=response.body.getReader(),chunks:Uint8Array[]=[];let size=0;
        try{while(true){const {value,done}=await reader.read();if(done)break;size+=value.length;if(size>row.size)throw Error('Upload exceeds declared size.');chunks.push(value);}}finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
        const bytes=Buffer.concat(chunks);
        if(size!==row.size||sha256Hex(bytes)!==row.sha256)throw Error('Upload integrity check failed.');
        validateGlb(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength));
        const etag=response.headers.get('etag');if(!etag)throw Error('Missing storage verification receipt.');
        // A unique immutable source per upload prevents one editor replacing another's bytes.
        await client.request('promote',{...input(companyId,id),etag});
        const projectScope={organizationId:viewer.organizationId,companyId,_id:row.projectId};
        const existing=await ThreeDProject.findOne(projectScope).lean();
        if(String(existing?.sourceId)!==id){
            const changed=await ThreeDProject.updateOne({...projectScope,revision:row.revision},{$set:{sourceId:row._id,review:'draft',reviewNote:''},$unset:{reviewedBy:1,reviewedAt:1},$inc:{revision:1}});
            if(!changed.matchedCount)throw Error('A newer version was saved elsewhere. Reopen it before saving again.');
        }
        await ThreeDFile.updateOne({...scope,lease},{$set:{state:'complete'},$unset:{lease:1,expiresAt:1}});
        await client.request('remove-staging',input(companyId,id)).catch(()=>{});
        return {id,revision:row.revision+1};
    }catch(e){await ThreeDFile.updateOne({...scope,lease},{$set:{state:'pending'},$unset:{lease:1}});throw e;}finally{client?.destroy();}
}
export async function readThreeDProject(viewer:CompanyViewer,companyId:string,id:string,versionId?:string){
    const scope=await threeDScope(viewer,companyId),project=await ThreeDProject.findOne({...scope,_id:objectIdSchema.parse(id)}).lean();
    if(!project)throw Error('Project not found.');
    const versions=await ThreeDFile.find({...scope,projectId:project._id,state:'complete'}).select('revision size createdAt userId').sort({revision:-1}).limit(100).lean();
    if(!project.sourceId)return {project,url:null,versions};
    const file=await ThreeDFile.findOne({...scope,_id:versionId?objectIdSchema.parse(versionId):project.sourceId,projectId:project._id,state:'complete'}).lean();
    if(!file)throw Error('The latest upload has not finished verification.');
    const client=await storage(viewer);try{return {project,versions,openedRevision:file.revision+1,url:await signed(client,companyId,String(file._id)),sha256:file.sha256,size:file.size};}finally{client.destroy();}
}

/** Review is bound to the exact saved revision. New saves invalidate approval. */
export async function reviewThreeDProject(viewer:CompanyViewer,companyId:string,data:unknown){
    const value=z.object({projectId:objectIdSchema,revision:z.number().int().positive(),review:z.enum(['ready','approved','changes_requested']),note:z.string().trim().max(2000).default('')}).strict().parse(data);
    const scope=await threeDScope(viewer,companyId);
    const project=await ThreeDProject.findOne({...scope,_id:value.projectId,revision:value.revision}).lean();
    if(!project?.sourceId||!await ThreeDFile.exists({...scope,_id:project.sourceId,projectId:project._id,state:'complete'}))throw Error('Save and verify the model before review.');
    if(value.review!=='ready'&&project.review!=='ready')throw Error('Send this version for review first.');
    const result=await ThreeDProject.updateOne({...scope,_id:project._id,revision:value.revision,sourceId:project.sourceId,review:project.review},{$set:{review:value.review,reviewNote:value.note,reviewedBy:viewer.userId,reviewedAt:new Date()}});
    if(!result.matchedCount)throw Error('The project changed. Reopen it before reviewing.');
    return {review:value.review,revision:value.revision};
}
