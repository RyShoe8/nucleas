import 'server-only';
import {createHash} from 'node:crypto';
import {z} from 'zod';
import type {CompanyViewer} from '@/lib/companies/companyProfile';
import {ThreeDProject} from '@/lib/models/ThreeDProject';
import {threeDScope,readThreeDProject,startThreeDUpload,completeThreeDUpload} from './projects';
import {inspectThreeD,editThreeD} from './edits';

/** Employees use the same versioned sources as people. This tool cannot approve or publish. */
export async function companyThreeD(viewer:CompanyViewer,companyId:string,input:{projectId?:string;revision?:number;operations?:string}){
    const scope=await threeDScope(viewer,companyId);
    if(!input.projectId){if(input.operations)throw Error('Choose and inspect a project before editing.');return {projects:await ThreeDProject.find(scope).select('title revision review updatedAt').sort({updatedAt:-1}).limit(40).lean(),studio:'Tools → 3D Studio',generation:'Unavailable until free capacity is verified. Never substitute a paid provider.'};}
    const saved=await readThreeDProject(viewer,companyId,input.projectId);
    if(!saved.url||!saved.size||!saved.sha256)throw Error('Save a model in this project first.');
    const response=await fetch(saved.url,{redirect:'error',signal:AbortSignal.timeout(90000),cache:'no-store'});
    if(!response.ok||!response.body)throw Error('Could not read the saved model.');
    const reader=response.body.getReader(),parts:Uint8Array[]=[];let size=0;
    try{while(true){const chunk=await reader.read();if(chunk.done)break;size+=chunk.value.length;if(size>saved.size)throw Error('Model exceeds its recorded size.');parts.push(chunk.value);}}finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
    const bytes=Buffer.concat(parts);
    if(size!==saved.size||createHash('sha256').update(bytes).digest('hex')!==saved.sha256)throw Error('Saved model failed integrity verification.');
    if(!input.operations)return {projectId:input.projectId,revision:saved.project.revision,review:saved.project.review,...inspectThreeD(bytes)};
    if(input.revision!==saved.project.revision)throw Error('Inspect the latest revision before editing.');
    const output=editThreeD(bytes,JSON.parse(z.string().max(16000).parse(input.operations)));
    const upload=await startThreeDUpload(viewer,companyId,{projectId:input.projectId,revision:input.revision,size:output.length,sha256:createHash('sha256').update(output).digest('hex')});
    const put=await fetch(upload.url,{method:'PUT',headers:{'Content-Type':'application/octet-stream'},body:new Uint8Array(output),redirect:'error',signal:AbortSignal.timeout(90000)});
    if(!put.ok)throw Error('Draft upload failed. The previous version is unchanged.');
    const result=await completeThreeDUpload(viewer,companyId,upload.id);
    return {projectId:input.projectId,revision:result.revision,status:'draft',message:'Saved a new draft version in Tools → 3D Studio. Human review is required; nothing was published.'};
}
