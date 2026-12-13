import 'server-only';
import {createHash,randomBytes} from 'node:crypto';
import {z} from 'zod';
import {AudioGeneration} from '@/lib/models/AudioGeneration';
import {VideoFile,VideoProject,VideoRender} from '@/lib/models/VideoStudio';
import {loadCompanyViewer,type CompanyViewer} from '@/lib/companies/companyProfile';
import {getVideoProject,videoScope} from './projects';
import {videoStorage,videoUrl,verifyVideoObject} from './storage';
import {videoStorageLease} from './storageLease';
import {audioRequestSchema,audioMetricsSchema,audioEditSchema,AUDIO_MODELS} from './audioContract';
import {directAudio} from './audioDirector';
const active=['queued','running'];
const hash=(token:string)=>createHash('sha256').update(token).digest('hex');
const config=()=>{const url=process.env.NUCLEAS_BROWSER_WORKER_URL?.replace(/\/+$/,'');const secret=process.env.NUCLEAS_BROWSER_WORKER_SECRET;return url&&secret?{url,secret}:null;};
const oid=z.string().regex(/^[a-f0-9]{24}$/);
export async function audioCapabilities(){
  const worker=config();if(!worker)return {available:false,engines:{},message:'The creative worker is not connected.'};
  try{const response=await fetch(`${worker.url}/audio/health`,{headers:{Authorization:`Bearer ${worker.secret}`},redirect:'error',signal:AbortSignal.timeout(70000)});if(!response.ok)throw Error('The browser worker needs the audio-generation update.');return await response.json();}
  catch(error){return {available:false,engines:{},message:error instanceof Error?error.message:'Audio worker unavailable.'};}
}
export async function listAudio(viewer:CompanyViewer,companyId:string,projectId:string,focusId?:string){
  await getVideoProject(viewer,companyId,projectId);
  const scope={organizationId:viewer.organizationId,companyId,projectId};
  const runs=await AudioGeneration.find(scope).select('-tokenHash -leaseUntil').sort({createdAt:-1}).limit(30).lean();
  if(!focusId)return runs;
  const focused=await AudioGeneration.findOne({...scope,_id:oid.parse(focusId)}).select('-tokenHash -leaseUntil').lean();
  return focused?[focused,...runs.filter(r=>String(r._id)!==focusId)]:runs;
}
export async function enqueueAudio(viewer:CompanyViewer,companyId:string,projectId:string,input:unknown){
  const request=audioRequestSchema.parse(input),project=await getVideoProject(viewer,companyId,projectId);
  const health=await audioCapabilities();if(!health.engines?.[request.kind]?.ready)throw Error(health.engines?.[request.kind]?.reason??health.message??'This free audio engine is not installed on the creative worker yet.');
  const unlock=await videoStorageLease(project._id,viewer.organizationId,companyId);
  try{
    if(await AudioGeneration.countDocuments({organizationId:viewer.organizationId,status:{$in:active}})>=10)throw Error('Finish or cancel queued audio before adding more.');
    const existing=await AudioGeneration.findOne({organizationId:viewer.organizationId,companyId,projectId,status:{$in:active}}).lean();
    if(existing)return {id:String(existing._id),status:existing.status};
    if(await VideoRender.exists({organizationId:viewer.organizationId,projectId,status:{$in:active},mode:'produce'}))throw Error('Wait for the current video production or cancel it before generating its audio.');
    const run=await AudioGeneration.create({organizationId:viewer.organizationId,companyId,projectId,userId:viewer.userId,request,progress:'Waiting for the audio worker'});
    return {id:String(run._id),status:run.status};
  }finally{await unlock();}
}
export async function dispatchAudioGenerations(){
  const worker=config();if(!worker)return {dispatched:false};
  const expired={status:'running',leaseUntil:{$lt:new Date()}};
  await AudioGeneration.updateMany({...expired,attempts:{$gte:2}},{$set:{status:'failed',error:'The audio worker stopped twice. Retry with a new take.'},$unset:{tokenHash:1,leaseUntil:1}});
  await AudioGeneration.updateMany({...expired,attempts:{$lt:2}},{$set:{status:'queued',progress:'Recovering interrupted audio'},$unset:{tokenHash:1,leaseUntil:1}});
  const token=randomBytes(32).toString('hex');
  const run=await AudioGeneration.findOneAndUpdate({status:'queued'},{$set:{status:'running',tokenHash:hash(token),leaseUntil:new Date(Date.now()+10*60000),progress:'Starting the audio worker'},$inc:{attempts:1}},{sort:{createdAt:1},new:true}).lean();
  if(!run)return {dispatched:false};
  const scope={_id:run._id,status:'running',tokenHash:hash(token)};
  try{
    const response=await fetch(`${worker.url}/audio/generate`,{method:'POST',headers:{Authorization:`Bearer ${worker.secret}`,'Content-Type':'application/json'},body:JSON.stringify({id:String(run._id),callback:`https://nucleas.app/api/internal/audio-generations/${run._id}`,token}),redirect:'error',signal:AbortSignal.timeout(12000)});
    if(response.status===409){await AudioGeneration.updateOne(scope,{$set:{status:'queued',progress:'Waiting for the current creative render'},$inc:{attempts:-1},$unset:{tokenHash:1,leaseUntil:1}});return {dispatched:false};}
    if(!response.ok)throw Error('The audio worker did not accept this generation.');return {dispatched:true,id:String(run._id)};
  }catch(error){await AudioGeneration.updateOne(scope,{$set:{status:run.attempts>=2?'failed':'queued',error:(error as Error).message},$unset:{tokenHash:1,leaseUntil:1}});return {dispatched:false};}
}
export async function authorizeAudio(id:string,token:string){
  oid.parse(id);if(!/^[a-f0-9]{64}$/.test(token))throw Error('Invalid audio authorization.');
  const run=await AudioGeneration.findOne({_id:id,tokenHash:hash(token),status:{$in:['running','ready']},leaseUntil:{$gt:new Date()}}).lean();
  if(!run)throw Error('Audio generation was cancelled, expired, or replaced.');return run;
}
export async function audioManifest(id:string,token:string){
  const run=await authorizeAudio(id,token);if(run.status!=='running')throw Error('Audio is already ready.');
  const viewer=await loadCompanyViewer(String(run.userId));if(!viewer||String(viewer.organizationId)!==String(run.organizationId))throw Error('The requester no longer has access.');
  await getVideoProject(viewer,String(run.companyId),String(run.projectId));
  const request=audioRequestSchema.parse(run.request);
  return {request,direction:run.direction,completed:run.variants.filter(v=>v.metrics).map(v=>v.index)};
}
export async function audioCallback(id:string,token:string,raw:unknown){
  const run=await authorizeAudio(id,token);
  const input=z.discriminatedUnion('action',[
    z.object({action:z.literal('heartbeat'),progress:z.string().max(180)}).strict(),
    z.object({action:z.literal('direct'),stage:z.enum(['plan','write','review'])}).strict(),
    z.object({action:z.literal('failed'),error:z.string().max(500)}).strict(),
    z.object({action:z.literal('upload'),index:z.number().int().min(0).max(1),seed:z.number().int(),size:z.number().int().positive().max(50*1024*1024),sha256:z.string().regex(/^[a-f0-9]{64}$/),metrics:audioMetricsSchema,engine:z.object({name:z.string().max(100),revision:z.string().max(100),license:z.string().max(40)}).strict()}).strict(),
    z.object({action:z.literal('complete'),index:z.number().int().min(0).max(1)}).strict(),
  ]).parse(raw);
  if(run.status==='ready'&&input.action==='complete')return {ready:true};
  if(run.status!=='running')throw Error('Audio generation is no longer running.');
  const scope={_id:run._id,status:'running',tokenHash:hash(token)},request=audioRequestSchema.parse(run.request);
  if(input.action==='heartbeat'){await AudioGeneration.updateOne(scope,{$set:{progress:input.progress,leaseUntil:new Date(Date.now()+10*60000)}});return {continue:true};}
  if(input.action==='failed'){await AudioGeneration.updateOne(scope,{$set:{status:'failed',error:input.error},$unset:{tokenHash:1,leaseUntil:1}});return {failed:true};}
  if(input.action==='direct'){
    if(run.direction)return run.direction;
    const viewer=await loadCompanyViewer(String(run.userId));if(!viewer||String(viewer.organizationId)!==String(run.organizationId))throw Error('The requester no longer has access.');
    await getVideoProject(viewer,String(run.companyId),String(run.projectId));
    return directAudio(viewer,String(run.companyId),id,hash(token),request,input.stage);
  }
  if(!run.direction||input.index>=request.variants)throw Error('Audio output does not match the requested direction.');
  const unlock=await videoStorageLease(run.projectId,run.organizationId,run.companyId);
  let storage:Awaited<ReturnType<typeof videoStorage>>|undefined;
  try{
    storage=await videoStorage(run.organizationId);
    await authorizeAudio(id,token);
    if(input.action==='upload'){
      if(input.engine.name!==AUDIO_MODELS[request.kind].name||input.engine.license!==AUDIO_MODELS[request.kind].license)throw Error('Unexpected audio engine or license.');
      if(input.metrics.rms<.0001||input.metrics.clippedFraction>.01)throw Error('Generated audio is silent or substantially clipped. Generate another take.');
      if(request.kind!=='narration'&&Math.abs(input.metrics.duration-request.duration)>.5)throw Error('Audio duration does not match the requested length.');
      const previous=run.variants.find(v=>v.index===input.index);
      let file=previous?.fileId?await VideoFile.findById(previous.fileId).lean():null;
      if(file&&(file.sha256!==input.sha256||file.size!==input.size))throw Error('A different take already occupies this output slot.');
      if(!file){file=(await VideoFile.create({organizationId:run.organizationId,companyId:run.companyId,projectId:run.projectId,userId:run.userId,name:`${request.kind}-take-${input.index+1}.wav`,extension:'wav',kind:'media',size:input.size,sha256:input.sha256,generatedAudio:{runId:run._id,kind:request.kind,seed:input.seed,engine:input.engine,metrics:input.metrics,script:request.script},expiresAt:new Date(Date.now()+3600000)})).toObject();
        const updated=await AudioGeneration.updateOne(scope,{$push:{variants:{index:input.index,fileId:file._id,seed:input.seed,engine:input.engine}}});if(!updated.matchedCount)throw Error('Audio was cancelled.');}
      return {id:String(file._id),url:await videoUrl(storage,String(run.companyId),String(file._id),'wav',true,file.size)};
    }
    const candidate=run.variants.find(v=>v.index===input.index),file=await VideoFile.findOne({_id:candidate?.fileId,organizationId:run.organizationId,companyId:run.companyId,projectId:run.projectId}).lean();if(!file)throw Error('Upload the generated take first.');
    if(file.state!=='complete'){
      const checked=await verifyVideoObject(await videoUrl(storage,String(run.companyId),String(file._id),'wav',true),file.size,file.sha256,'wav');await authorizeAudio(id,token);
      await storage.request('promote',{companyId:String(run.companyId),assetId:String(file._id),kind:'video',extension:'wav',etag:checked.etag});
      await VideoFile.updateOne({_id:file._id},{$set:{state:'complete'},$unset:{expiresAt:1}});
      await storage.request('remove-staging',{companyId:String(run.companyId),assetId:String(file._id),kind:'video',extension:'wav'}).catch(()=>{});
    }
    const changed=await AudioGeneration.updateOne({...scope,'variants.index':input.index},{$set:{'variants.$.metrics':file.generatedAudio?.metrics}});if(!changed.matchedCount)throw Error('Audio was cancelled before completion.');
    const current=await AudioGeneration.findById(run._id).lean();if(current?.variants.filter(v=>v.metrics).length===request.variants)await AudioGeneration.updateOne(scope,{$set:{status:'ready',progress:'Listen, edit and add the take you prefer',leaseUntil:new Date(Date.now()+10*60000)}});
    return {saved:true};
  }finally{storage?.destroy();await unlock();}
}
export async function actOnAudio(viewer:CompanyViewer,companyId:string,id:string,action:'cancel'|'reject'|'accept',data?:unknown,projectId?:string){
  const scope={...await videoScope(viewer,companyId),_id:oid.parse(id),...(projectId?{projectId:oid.parse(projectId)}:{})};
  const run=await AudioGeneration.findOne(scope).lean();if(!run)throw Error('Audio generation not found.');
  if(action==='cancel'||action==='reject'){
    const release=await videoStorageLease(run.projectId,viewer.organizationId,companyId);
    try{
    const changed=await AudioGeneration.updateOne({...scope,status:{$in:action==='cancel'?active:['ready','failed']}},{$set:{status:action==='cancel'?'cancelled':'rejected'},$unset:{tokenHash:1,leaseUntil:1}});if(!changed.matchedCount)throw Error('This audio has already been handled.');
    }finally{await release();}
    const worker=config();if(action==='cancel'&&worker)await fetch(`${worker.url}/audio/cancel`,{method:'POST',headers:{Authorization:`Bearer ${worker.secret}`,'Content-Type':'application/json'},body:JSON.stringify({id}),redirect:'error',signal:AbortSignal.timeout(10000)}).catch(()=>{});return {saved:true};
  }
  const input=z.object({fileId:oid,sourceFileId:oid,edit:audioEditSchema}).strict().parse(data);
  if(run.status==='accepted'&&String(run.acceptedFileId)===input.fileId)return {saved:true};
  if(run.status!=='ready'||!run.variants.some(v=>String(v.fileId)===input.sourceFileId&&v.metrics))throw Error('Choose a completed take from this generation.');
  const unlock=await videoStorageLease(run.projectId,viewer.organizationId,companyId);
  try{
    const file=await VideoFile.findOne({_id:input.fileId,organizationId:viewer.organizationId,companyId,projectId:run.projectId,kind:'media',extension:'wav',state:'complete',userId:viewer.userId}).lean();if(!file)throw Error('Save your edited WAV before accepting it.');
    if(input.edit.end>(run.variants.find(v=>String(v.fileId)===input.sourceFileId)?.metrics?.duration??0)+.05)throw Error('The edit is outside the generated take.');
    const sourceTake=run.variants.find(v=>String(v.fileId)===input.sourceFileId)!;
    await VideoFile.updateOne({_id:file._id},{$set:{generatedAudio:{runId:run._id,kind:run.request.kind,sourceFileId:input.sourceFileId,edit:input.edit,script:run.request.script,reviewedBy:viewer.userId,seed:sourceTake.seed,sourceMetrics:sourceTake.metrics,engine:{...sourceTake.engine,source:AUDIO_MODELS[run.request.kind as keyof typeof AUDIO_MODELS].source}}}});
    await VideoProject.updateOne({_id:run.projectId,organizationId:viewer.organizationId},{$addToSet:{mediaIds:file._id}});
    const updated=await AudioGeneration.updateOne({...scope,status:'ready'},{$set:{status:'accepted',acceptedFileId:file._id,acceptedBy:viewer.userId,acceptedAt:new Date(),edit:input.edit}});if(!updated.matchedCount)throw Error('This take was already handled.');
    return {saved:true,fileId:String(file._id)};
  }finally{await unlock();}
}
export async function activeAudioSources(projectId:unknown){return (await AudioGeneration.find({projectId,status:{$in:['queued','running','ready']}}).select('variants.fileId').lean()).flatMap(r=>r.variants.map(v=>String(v.fileId)));}
export async function dispatchCreativeWork(){
  const [audio,video]=await Promise.all([AudioGeneration.findOne({status:{$in:active}}).sort({createdAt:1}).select('createdAt').lean(),VideoRender.findOne({status:{$in:active}}).sort({createdAt:1}).select('createdAt').lean()]);
  const {dispatchVideoRenders}=await import('./background');
  if(audio&&(!video||audio.createdAt<video.createdAt)){const a=await dispatchAudioGenerations();const v=await dispatchVideoRenders();return {audio:a,video:v};}
  const v=await dispatchVideoRenders();const a=await dispatchAudioGenerations();return {video:v,audio:a};
}
