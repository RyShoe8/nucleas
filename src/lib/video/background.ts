import {AudioGeneration} from '@/lib/models/AudioGeneration';
import 'server-only';
import {createHash,randomBytes} from 'node:crypto';
import {z} from 'zod';
import {getCompanyProfile,loadCompanyViewer,type CompanyViewer} from '@/lib/companies/companyProfile';
import {assertSafePublicHttpsUrl} from '@/lib/ai/tools/ssrf';
import {VideoProject,VideoFile,VideoRender} from '@/lib/models/VideoStudio';
import {getVideoProject,videoScope} from './projects';
import {videoStorageLease} from './storageLease';
import {videoStorage,videoUrl,verifyVideoObject} from './storage';
import {objectId,MAX_VIDEO_BYTES} from './contracts';
import {productionOptionsSchema} from './productionContract';
export const ACTIVE_RENDERS=['queued','running'];
export const BACKGROUND_MEDIA_LIMIT=256*1024*1024;
const tokenHash=(token:string)=>createHash('sha256').update(token).digest('hex');
const workerConfig=()=>{const url=process.env.NUCLEAS_BROWSER_WORKER_URL?.replace(/\/+$/,'');const secret=process.env.NUCLEAS_BROWSER_WORKER_SECRET;return url&&secret?{url,secret}:null;};
/** Video render slots: the optional video-only worker first, then the main browser worker. Same shared secret. */
const renderWorkers=()=>{const main=workerConfig();if(!main)return [];const video=process.env.NUCLEAS_VIDEO_WORKER_URL?.trim().replace(/\/+$/,'');return video&&video!==main.url?[{url:video,secret:main.secret},main]:[main];};
export async function enqueueVideoRender(viewer:CompanyViewer,companyId:string,projectId:string,production?:unknown){
  if(!workerConfig())throw Error('The existing browser worker is not connected. Use Render here until it is available.');
  const p=await getVideoProject(viewer,companyId,projectId),release=await videoStorageLease(p._id,viewer.organizationId,companyId);
  try{
    if(production&&await AudioGeneration.exists({organizationId:viewer.organizationId,companyId,projectId,status:{$in:['queued','running']}}))throw Error('Finish generating and reviewing the project audio before producing the video.');
    const current=await getVideoProject(viewer,companyId,projectId);
    const options=production?productionOptionsSchema.parse(production):undefined;
    if(options?.captureUrls?.length){const company=await getCompanyProfile(viewer,companyId);const hosts=new Set([company?.domain,...company?.websites??[]].filter(Boolean).map(s=>new URL(String(s).startsWith('http')?String(s):`https://${s}`).hostname.replace(/^www\./,'')));for(const url of options.captureUrls)if(!hosts.has(assertSafePublicHttpsUrl(url).hostname.replace(/^www\./,'')))throw Error('Capture pages must belong to a website saved on this company.');}
    const source=await VideoFile.findOne({_id:current.sourceId,organizationId:viewer.organizationId,companyId,projectId,state:'complete',kind:'source'}).lean();
    if(!source&&!production)throw Error('Save an editable version before rendering.');
    if(production&&current.editor!=='filmcraft')throw Error('Use a video timeline for a complete production. Motion compositions can be rendered and imported as assets.');
    const mediaIds=production?current.mediaIds:source!.mediaIds;
    const media=await VideoFile.find({_id:{$in:mediaIds},organizationId:viewer.organizationId,companyId,projectId,kind:'media',state:'complete'}).lean();
    if(media.length!==mediaIds.length)throw Error('The saved edit has missing media. Reimport it before rendering.');
    if(production&&media.some(f=>['srt','vtt'].includes(f.extension)))throw Error('Automatic production generates captions from speech. Use a separate timeline for imported subtitle files.');
    if(production&&!media.length&&!options?.captureUrls?.length)throw Error('Record, import footage, or choose company pages before starting production.');
    if(media.length>32||media.reduce((n,f)=>n+f.size,source?.size??0)>BACKGROUND_MEDIA_LIMIT)throw Error('Background previews support up to 32 media files and 256 MB of inputs. Split this into shorter sequences.');
    const previous=await VideoRender.findOne({projectId,organizationId:viewer.organizationId,companyId,status:{$in:ACTIVE_RENDERS}}).lean();
    if(previous)return {id:String(previous._id),status:previous.status};
    const run=await VideoRender.create({organizationId:viewer.organizationId,companyId,projectId,userId:viewer.userId,sourceId:source?._id,mediaIds,revision:current.revision,editor:current.editor,mode:production?'produce':'render',options,progress:'Waiting for a render slot'});
    await VideoProject.updateOne({_id:p._id,organizationId:viewer.organizationId,companyId},{$set:{latestRenderId:run._id}});
    return {id:String(run._id),status:'queued'};
  }finally{await release();}
}
export async function cancelVideoRender(viewer:CompanyViewer,companyId:string,id:string){
  const scope=await videoScope(viewer,companyId);
  const result=await VideoRender.updateOne({...scope,_id:objectId.parse(id),status:{$in:ACTIVE_RENDERS}},{$set:{status:'cancelled',progress:'Cancelled'},$unset:{tokenHash:1,leaseUntil:1}});
  if(result.modifiedCount)await Promise.all(renderWorkers().map(config=>fetch(`${config.url}/video/cancel`,{method:'POST',headers:{Authorization:`Bearer ${config.secret}`,'Content-Type':'application/json'},body:JSON.stringify({id}),redirect:'error',signal:AbortSignal.timeout(5000)}).catch(()=>{})));
  return {cancelled:Boolean(result.modifiedCount)};
}
/** Durable queue; a lost worker gets one fresh attempt. At most one render is dispatched per worker per call. */
export async function dispatchVideoRenders(){
  const workers=renderWorkers();if(!workers.length)return {dispatched:false};
  const expired={status:'running',leaseUntil:{$lt:new Date()}};
  // A crash after storage promotion can leave a verified file without the final render receipt.
  const interrupted=await VideoRender.find({...expired,outputFileId:{$type:'objectId'},technical:{$type:'object'}})
    .select('organizationId companyId projectId revision sourceId outputFileId tokenHash technical').lean();
  for(const run of interrupted){
    if(!technicalSchema.safeParse(run.technical).success)continue;
    const saved=await VideoFile.exists({_id:run.outputFileId,organizationId:run.organizationId,companyId:run.companyId,
      projectId:run.projectId,sourceId:run.sourceId??null,revision:run.revision,kind:'render',extension:'mp4',state:'complete'});
    if(saved)await VideoRender.updateOne({...expired,_id:run._id,outputFileId:run.outputFileId,tokenHash:run.tokenHash},
      {$set:{status:'completed',progress:'Recovered the verified export for review'},$unset:{leaseUntil:1,tokenHash:1}});
  }
  await VideoRender.updateMany({...expired,attempts:{$gte:2}},{$set:{status:'failed',error:'The render worker stopped responding twice. Retry from the saved edit.'},$unset:{tokenHash:1,leaseUntil:1}});
  await VideoRender.updateMany({...expired,attempts:{$lt:2}},{$set:{status:'queued',progress:'Recovering an interrupted render'},$unset:{tokenHash:1,leaseUntil:1,outputFileId:1,technical:1}});
  const ids:string[]=[];
  for(const config of workers){const r=await dispatchTo(config);if(r.id)ids.push(r.id);if(r.empty)break;}
  return ids.length?{dispatched:true,id:ids[0],ids}:{dispatched:false};
}
async function dispatchTo(config:{url:string;secret:string}):Promise<{id?:string;empty?:boolean}>{
  const token=randomBytes(32).toString('hex');
  const run=await VideoRender.findOneAndUpdate({status:'queued'},{$set:{status:'running',tokenHash:tokenHash(token),leaseUntil:new Date(Date.now()+30*60000),progress:'Starting the render worker'},$inc:{attempts:1}},{sort:{createdAt:1},new:true}).lean();
  if(!run)return {empty:true};
  try{
    const response=await fetch(`${config.url}/video/render`,{method:'POST',headers:{Authorization:`Bearer ${config.secret}`,'Content-Type':'application/json'},body:JSON.stringify({id:String(run._id),callback:`https://nucleas.app/api/internal/video-renders/${run._id}`,token}),redirect:'error',signal:AbortSignal.timeout(12000)});
    if(response.status===409){await VideoRender.updateOne({_id:run._id,status:'running',tokenHash:tokenHash(token)},{$set:{status:'queued',progress:'Waiting for the current render to finish'},$inc:{attempts:-1},$unset:{tokenHash:1,leaseUntil:1}});return {};}
    if(!response.ok)throw Error(response.status===404?'The browser worker needs the video-rendering update.':'The render worker could not accept this request.');
    return {id:String(run._id)};
  }catch(error){
    // A timeout may mean the worker accepted it. Revoke its token before retrying.
    await VideoRender.updateOne({_id:run._id,status:'running',tokenHash:tokenHash(token)},{$set:{status:run.attempts>=2?'failed':'queued',error:error instanceof Error?error.message:'The render worker is unavailable.',progress:'Waiting to reconnect'},$unset:{tokenHash:1,leaseUntil:1}});
    return {};
  }
}
export async function authorizeVideoRender(id:string,token:string){
  objectId.parse(id);if(!/^[a-f0-9]{64}$/.test(token))throw Error('Invalid render authorization.');
  const run=await VideoRender.findOne({_id:id,tokenHash:tokenHash(token),status:{$in:['running','completed']},leaseUntil:{$gt:new Date()}}).lean();
  if(!run)throw Error('The render was cancelled, expired or replaced.');return run;
}
export async function videoRenderManifest(id:string,token:string){
  let run=await authorizeVideoRender(id,token);if(run.status!=='running')throw Error('Render already completed.');
  if(run.mode==='produce'&&!run.captureSaved&&run.captureFileId){
    const captured=await VideoFile.exists({_id:run.captureFileId,projectId:run.projectId,organizationId:run.organizationId,state:'complete'});
    if(captured){await VideoRender.updateOne({_id:run._id,tokenHash:run.tokenHash,status:'running'},{$set:{captureSaved:true},$addToSet:{mediaIds:run.captureFileId}});run=await authorizeVideoRender(id,token);}
  }
  // Recover a saved source even if the response or subsequent run update was lost.
  if(run.mode==='produce'&&!run.editSaved&&run.sourceUploadId){
    const current=await VideoProject.findOne({_id:run.projectId,sourceId:run.sourceUploadId}).lean();
    const file=await VideoFile.findOne({_id:run.sourceUploadId,state:'complete'}).lean();
    if(current&&file){await VideoRender.updateOne({_id:run._id,tokenHash:run.tokenHash,status:'running'},{$set:{editSaved:true,sourceId:file._id,revision:current.revision}});run=await authorizeVideoRender(id,token);}
  }
  const client=await videoStorage(run.organizationId);
  try{
    const files=await VideoFile.find({organizationId:run.organizationId,companyId:run.companyId,projectId:run.projectId,_id:{$in:[run.sourceId,...run.mediaIds]},state:'complete'}).lean();
    if(files.length!==run.mediaIds.length+(run.sourceId?1:0))throw Error('Source media are unavailable.');
    const signed=await Promise.all(files.map(async f=>{const a=f.analysis;const reusable=a?.version===2&&a.sha256===f.sha256&&(!run.options?.captions||!['unchecked','unavailable'].includes(a.audio));return {id:String(f._id),name:`${f._id}.${f.extension}`,size:f.size,sha256:f.sha256,silent:Boolean(f.captureSources?.length),audioRole:f.generatedAudio?.kind,...(reusable?{analysis:{id:String(f._id),duration:a.duration,width:a.width,height:a.height,frames:[],audioRole:f.generatedAudio?.kind,audio:a.audio,transcript:a.transcript,warnings:a.warnings}}:{}),url:await videoUrl(client,String(run.companyId),String(f._id),f.extension)};}));
    let playBoundBrand=false;
    if(run.mode==='produce'&&!run.editSaved){
      const project=await VideoProject.findById(run.projectId).select('launchPromo').lean();
      if(project?.launchPromo)playBoundBrand=true;
      else {
        const viewer=await loadCompanyViewer(String(run.userId));
        const company=viewer&&String(viewer.organizationId)===String(run.organizationId)?await getCompanyProfile(viewer,String(run.companyId)):null;
        playBoundBrand=/^(?:https?:\/\/)?(?:www\.)?playbound\.club(?:\/|$)/i.test(company?.domain??'');
      }
    }
    return {playBoundBrand,editor:run.editor,mode:run.mode,editSaved:run.editSaved,capture:run.captureSaved?undefined:run.options?.captureUrls,options:run.options,source:signed.find(f=>f.id===String(run.sourceId)),media:signed.filter(f=>f.id!==String(run.sourceId))};
  }finally{client.destroy();}
}
const technicalSchema=z.object({width:z.number().int().min(1).max(3840),height:z.number().int().min(1).max(3840),duration:z.number().positive().max(1200),frameDecoded:z.literal(true)}).strict();
export async function videoRenderCallback(id:string,token:string,raw:unknown){
  if(raw&&typeof raw==='object'&&'action'in raw&&['capture-upload','capture-complete','analyze','plan','compose','review','source-upload','source-complete','quality'].includes(String(raw.action))){const {productionCallback}=await import('./production');return productionCallback(id,token,raw);}
  const input=z.discriminatedUnion('action',[
    z.object({action:z.literal('heartbeat'),progress:z.string().max(180)}).strict(),
    z.object({action:z.literal('failed'),error:z.string().max(400)}).strict(),
    z.object({action:z.literal('upload'),size:z.number().int().positive().max(MAX_VIDEO_BYTES),sha256:z.string().regex(/^[a-f0-9]{64}$/),technical:technicalSchema}).strict(),
    z.object({action:z.literal('complete')}).strict(),
  ]).parse(raw);
  const run=await authorizeVideoRender(id,token),scope={_id:run._id,tokenHash:tokenHash(token),status:'running'};
  if(run.status==='completed'&&input.action==='complete')return {completed:true};
  if(run.status!=='running')throw Error('Render already completed.');
  if(input.action==='heartbeat'){
    const updated=await VideoRender.updateOne(scope,{$set:{progress:input.progress,leaseUntil:new Date(Date.now()+30*60000)}});if(!updated.matchedCount)throw Error('Render was cancelled.');return {continue:true};
  }
  if(input.action==='failed'){await VideoRender.updateOne(scope,{$set:{status:'failed',error:input.error,progress:'Stopped'},$unset:{tokenHash:1,leaseUntil:1}});return {failed:true};}
  if(run.mode==='produce'&&(!run.editSaved||!run.quality))throw Error('Save the reviewed edit and inspect the rendered output before completing production.');
  const release=await videoStorageLease(run.projectId,run.organizationId,run.companyId);let client:Awaited<ReturnType<typeof videoStorage>>|undefined;
  try{
    await authorizeVideoRender(id,token);client=await videoStorage(run.organizationId);
    if(input.action==='upload'){
      let file=run.outputFileId?await VideoFile.findById(run.outputFileId).lean():null;
      if(file&&(file.sha256!==input.sha256||file.size!==input.size))throw Error('This render already has different output bytes.');
      if(!file){file=(await VideoFile.create({organizationId:run.organizationId,companyId:run.companyId,projectId:run.projectId,userId:run.userId,name:`preview-v${run.revision}.mp4`,extension:'mp4',kind:'render',state:'pending',size:input.size,sha256:input.sha256,sourceId:run.sourceId,revision:run.revision,expiresAt:new Date(Date.now()+3600000)})).toObject();
        const changed=await VideoRender.updateOne(scope,{$set:{outputFileId:file._id,technical:input.technical}});if(!changed.matchedCount)throw Error('Render was cancelled.');}
      return {url:await videoUrl(client,String(run.companyId),String(file._id),'mp4',true,file.size)};
    }
    const file=await VideoFile.findOne({_id:run.outputFileId,organizationId:run.organizationId,companyId:run.companyId,projectId:run.projectId}).lean();if(!file)throw Error('No render was uploaded.');
    if(file.state!=='complete'){
      const verified=await verifyVideoObject(await videoUrl(client,String(run.companyId),String(file._id),'mp4',true),file.size,file.sha256,'mp4');
      await authorizeVideoRender(id,token);
      await client.request('promote',{companyId:String(run.companyId),assetId:String(file._id),kind:'video',extension:'mp4',etag:verified.etag});
      await VideoFile.updateOne({_id:file._id,state:'pending'},{$set:{state:'complete'},$unset:{expiresAt:1}});
      await client.request('remove-staging',{companyId:String(run.companyId),assetId:String(file._id),kind:'video',extension:'mp4'}).catch(()=>{});
    }
    const changed=await VideoRender.updateOne(scope,{$set:{status:'completed',progress:'Ready for your review',leaseUntil:new Date(Date.now()+10*60000)}});
    if(!changed.matchedCount){
      if(await VideoRender.exists({_id:run._id,status:'completed',outputFileId:file._id}))return {completed:true};
      await VideoFile.updateOne({_id:file._id,approvedAt:{$exists:false}},{$set:{state:'pending',expiresAt:new Date()}});throw Error('Render was cancelled before completion.');}return {completed:true};
  }finally{client?.destroy();await release();}
}
export async function activeVideoSources(projectId:unknown){return (await VideoRender.find({projectId,status:{$in:ACTIVE_RENDERS}}).select('sourceId sourceUploadId captureFileId mediaIds').lean()).flatMap(r=>[r.sourceId,r.sourceUploadId,r.captureFileId,...r.mediaIds].filter(Boolean).map(String));}
