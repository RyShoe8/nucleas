import 'server-only';
import { createHash } from 'node:crypto';
import { Types } from 'mongoose';
import { VideoFile, VideoProject, VideoRender } from '@/lib/models/VideoStudio';
import { loadCompanyViewer, type CompanyViewer } from '@/lib/companies/companyProfile';
import { fetchPublic, fetchPublicText } from '@/lib/publishing/fetchPublic';
import { launchVideoBrief } from '@/lib/publishing/gameLaunch';
import { startVideoUpload, completeVideoUpload } from './projects';
import { importVideoRender } from './imports';
import { enqueueVideoRender } from './background';

type Job = { _id: Types.ObjectId; organizationId: Types.ObjectId; companyId: Types.ObjectId; createdByUserId: Types.ObjectId };
export function launchProjectId(jobId: string, gameUrl: string) {
  return createHash('sha256').update(jobId + '\n' + gameUrl).digest('hex').slice(0,24);
}

export async function queueLaunchPromo(job: Job, title: string, gameUrl: string) {
  const id = launchProjectId(String(job._id),gameUrl);
  const scope = { _id: new Types.ObjectId(id), organizationId: job.organizationId, companyId: job.companyId };
  await VideoProject.updateOne(scope, { $setOnInsert: {
    userId: job.createdByUserId, title: (title + ' · PlayBound launch promo').slice(0,160), editor:'filmcraft', studio:'video',
    brief: launchVideoBrief + ' Aim for 45 seconds. Show what makes ' + title + ' worth playing. Source: ' + gameUrl,
    launchPromo:{ jobId:job._id, gameTitle:title, gameUrl, state:'pending', nextAttemptAt:new Date(), attempts:0 },
    productionOptions:{ aspect:'landscape', duration:60, captions:false },
  } }, {upsert:true});
  return id;
}

type Clip = { url:string; source:string };
const clipHost = (host:string) => ['playbound.club','www.playbound.club','s3.rogly.net','upload.wikimedia.org'].includes(host)
  || host.endsWith('.steamstatic.com') || host.endsWith('.steamcontent.com');
export function catalogClips(html:string, page:string):Clip[] {
  const section = html.match(/<details\b[^>]*\bid=["']media-videos["'][^>]*>([\s\S]*?)<\/details>/i)?.[1] ?? '';
  const clips = new Set<string>();
  for (const tag of section.matchAll(/<(?:video|source)\b[^>]*\bsrc=["']([^"']+)["']/gi)) {
    try {
      const url = new URL(tag[1].replace(/&amp;/g,'&'),page);
      if(url.protocol==='https:' && !url.port && !url.username && !url.password && clipHost(url.hostname) && /\.(mp4|webm)$/i.test(url.pathname)) clips.add(url.href);
    } catch { /* A malformed media entry does not invalidate the other clips. */ }
  }
  return [...clips].map(url=>({url,source:page}));
}

async function publicClips(title:string):Promise<Clip[]> {
  const api=new URL('https://commons.wikimedia.org/w/api.php');
  api.search=new URLSearchParams({action:'query',format:'json',generator:'search',gsrnamespace:'6',gsrsearch:'"'+title.replace(/["\r\n]/g,' ')+'" filetype:video',gsrlimit:'8',prop:'imageinfo',iiprop:'url|mime|extmetadata'}).toString();
  const response=await fetchPublicText(api.href,{maxBytes:500000,timeoutMs:10000,fetcher:fetch});
  type FileEntry={title:string;imageinfo?:{url:string;descriptionurl:string;mime:string;extmetadata?:{LicenseShortName?:{value?:string}}}[]};
  const result=JSON.parse(response.text);
  if(result.error)throw Error('The public footage search could not complete.');
  const pages=Object.values(result.query?.pages??{}) as FileEntry[];
  const words=(value:string)=>' '+value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim()+' ';
  return pages.flatMap(page=>{
    const file=page.imageinfo?.[0];
    if(!file || !words(page.title).includes(words(title)) || !['video/webm','video/mp4'].includes(file.mime) || !/^(CC0|public domain)/i.test(file.extmetadata?.LicenseShortName?.value??''))return [];
    return new URL(file.url).origin==='https://upload.wikimedia.org' ? [{url:file.url,source:file.descriptionurl}] : [];
  });
}

async function importPublicClip(viewer:CompanyViewer, company:string, projectId:string, clip:Clip) {
  const {bytes,contentType}=await fetchPublic(clip.url,{maxBytes:60*1024*1024,timeoutMs:30000,fetcher:(url,init)=>{
    if(!clipHost(new URL(url).hostname))throw Error('Unexpected footage delivery host.');
    return fetch(url,init);
  }});
  const ext=contentType==='video/webm'?'webm':contentType==='video/mp4'?'mp4':null;
  if(!ext)throw Error('Source did not return an MP4 or WebM video.');
  const digest=createHash('sha256').update(bytes).digest('hex');
  if(await VideoFile.exists({projectId,companyId:company,organizationId:viewer.organizationId,sha256:digest,state:'complete'}))return;
  const upload=await startVideoUpload(viewer,company,{projectId,revision:0,kind:'media',name:'release-footage.'+ext,size:bytes.length,sha256:digest});
  const saved=await fetch(upload.url,{method:'PUT',redirect:'error',body:Buffer.from(bytes),headers:{'Content-Type':'application/octet-stream'},signal:AbortSignal.timeout(60000)});
  if(!saved.ok)throw Error('Could not store the source footage.');
  await completeVideoUpload(viewer,company,upload.id);
}

/** One bounded source search per worker tick. Keep the text campaign available during production. */
export async function prepareNextLaunchPromo() {
  const now=new Date();
  const project=await VideoProject.findOneAndUpdate({'launchPromo.state':{$in:['pending','preparing']},'launchPromo.nextAttemptAt':{$lte:now}},
    {$set:{'launchPromo.state':'preparing','launchPromo.nextAttemptAt':new Date(+now+10*60000)},$inc:{'launchPromo.attempts':1}},{sort:{'launchPromo.nextAttemptAt':1},new:true}).lean();
  const promo=project?.launchPromo;
  if(!project||!promo?.gameTitle||!promo.gameUrl)return;
  const company=String(project.companyId),id=String(project._id);
  const scope={_id:project._id,'launchPromo.attempts':promo.attempts};
  try {
    const viewer=await loadCompanyViewer(String(project.userId));
    if(!viewer||String(viewer.organizationId)!==String(project.organizationId))throw Error('Company video access unavailable.');
    const sameCompany={organizationId:project.organizationId,companyId:project.companyId};
    const matches=await VideoProject.find({...sameCompany,launchPromo:{$exists:false},title:promo.gameTitle}).collation({locale:'en',strength:2}).select('_id').limit(8).lean();
    const extensions = { $in:['mp4','webm','mov'] };
    const existing=await VideoFile.find({...sameCompany,projectId:{$in:matches.map(p=>p._id)},state:'complete',$or:[{kind:'media'},{kind:'render',approvedAt:{$exists:true}}],extension:extensions,size:{$lte:60*1024*1024}}).sort({approvedAt:-1}).limit(2).lean();
    for(const file of existing){
      await importVideoRender(viewer,company,id,String(file._id),file.kind === 'media' ? 'media' : 'render');
      await VideoProject.updateOne(scope,{$addToSet:{'launchPromo.sources':'Video Studio: '+file.name}});
    }
    if(!existing.length&&!project.mediaIds.length){
      const page=promo.gameUrl+'?tab=media';
      const html=await fetchPublicText(page,{maxBytes:3000000,timeoutMs:15000});
      const listed=catalogClips(html.text,page);
      const embed=html.text.match(/<iframe\b[^>]*\bsrc=["'](https:\/\/(?:www\.)?(?:youtube(?:-nocookie)?\.com\/embed|player\.vimeo\.com\/video)\/[\w-]+)["']/i)?.[1];
      if(embed) await VideoProject.updateOne(scope,{$addToSet:{'launchPromo.sources':embed}});
      const clips=listed.length?listed:await publicClips(promo.gameTitle);
      if(!clips.length){
        await VideoProject.updateOne(scope,{$set:{'launchPromo.state':'needs_footage','launchPromo.note':'No matching Studio footage or reusable downloadable clip found. Add an existing cleared clip in Video Studio to produce the promo. The social drafts remain available.'}});
        return;
      }
      for(const clip of clips.slice(0,2)){
        await importPublicClip(viewer,company,id,clip);
        await VideoProject.updateOne(scope,{$addToSet:{'launchPromo.sources':{$each:[clip.source,clip.url]}}});
      }
    }
    if(!await VideoRender.exists({...sameCompany,projectId:id})){
      await enqueueVideoRender(viewer,company,id,{aspect:'landscape',duration:60,captions:false});
    }
    await VideoProject.updateOne(scope,{$set:{'launchPromo.state':'queued','launchPromo.note':'Footage is ready. Follow the render below and review the finished promo.'}});
  }catch(error){
    await VideoProject.updateOne(scope,{$set:{'launchPromo.state':promo.attempts>=3?'failed':'pending','launchPromo.nextAttemptAt':new Date(Date.now()+10*60000),'launchPromo.note':(error instanceof Error?error.message:'Video preparation failed.').slice(0,400)}});
  }
}
