import 'server-only';
import { createHash } from 'node:crypto';
import { openCreativeStorage,creativeUrl,type CreativeStorageClient,CREATIVE_PREFIX } from '@/lib/storage/roglyCreative';
import { Types } from 'mongoose';
import { MAX_VIDEO_BYTES,videoExtension } from './contracts';
import { videoSourceReferences } from './source';
export function videoKeys(organizationId:string,companyId:string,assetId:string,extension:string){
  if(![organizationId,companyId,assetId].every(id=>/^[a-f0-9]{24}$/i.test(id)))throw Error('Invalid video scope.');
  videoExtension(`source.${extension}`);
  return {staging:`${CREATIVE_PREFIX}staging/${organizationId}/${companyId}/${assetId}.${extension}`,source:`${CREATIVE_PREFIX}organizations/${organizationId}/companies/${companyId}/videos/${assetId}/source.${extension}`};
}
export async function videoStorage(organizationId:Types.ObjectId){const client=await openCreativeStorage(organizationId);if(!client)throw Error('Reconnect the existing PlayBound creative-storage connection.');return client;}
export async function videoUrl(client:CreativeStorageClient,companyId:string,id:string,extension:string,staging=false,size?:number){
  const keys=videoKeys(client.organizationId,companyId,id,extension);
  const result=await client.request(size===undefined?'download':'upload',{companyId,assetId:id,kind:'video',extension,staging,...(size===undefined?{}:{size})});
  return creativeUrl(result.url,staging?keys.staging:keys.source);
}
/** Hash streaming uploads without retaining a 500 MB movie in a serverless function. */
export async function verifyVideoObject(url:string,size:number,sha256:string,extension:string){
  if(size<1||size>MAX_VIDEO_BYTES)throw Error('Invalid video size.');
  const response=await fetch(url,{redirect:'error',cache:'no-store',signal:AbortSignal.timeout(240000)});
  if(!response.ok||!response.body)throw Error('Could not verify uploaded media.');
  const reader=response.body.getReader(),hash=createHash('sha256');let count=0;const projectChunks:Uint8Array[]=[];
  try{while(true){const{done,value}=await reader.read();if(done)break;count+=value.length;if(count>size)throw Error('Upload is larger than expected.');hash.update(value);if(extension==='fcproj'||extension==='ecproj'){if(count>8*1024*1024)throw Error('Editor project metadata exceeds 8 MB.');projectChunks.push(value);}}}finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
  if(count!==size||hash.digest('hex')!==sha256)throw Error('Uploaded bytes do not match. Upload this file again.');
  let mediaIds:string[]|undefined;
  if(projectChunks.length){
    mediaIds=videoSourceReferences(Buffer.concat(projectChunks).toString('utf8'),extension);
  }
  const etag=response.headers.get('etag');if(!etag)throw Error('Storage did not provide a verification receipt.');return {etag,mediaIds};
}
