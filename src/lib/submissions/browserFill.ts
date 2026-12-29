import 'server-only';
import {executionRoute} from '../operator/routing';
import { randomBytes } from 'node:crypto';
import {Types} from 'mongoose';
import {validateSubmissionContact} from './inboxes';
import {updateLinkOpportunity} from '@/lib/jobs/linkOpportunities';
import {loadCompanyViewer,getCompanyProfile,isCompanyManager,type CompanyViewer} from '@/lib/companies/companyProfile';
import {Job} from '@/lib/models/Job';
import {LinkOpportunity} from '@/lib/models/LinkOpportunity';
import {LocalListingAttempt} from '@/lib/models/LocalListingAttempt';
import {BrowserFillHandoff} from '@/lib/models/BrowserFillHandoff';
import {linkSubmissionPacket} from '@/lib/jobs/linkSubmission';
import {isSafePublicHttpsUrl} from '@/lib/ai/tools/ssrf';
import { sha256Hex } from '@/lib/security/sha256';

export async function createBrowserFill(viewer:CompanyViewer,id:unknown,execute=false,auto=false){
  if(!isCompanyManager(viewer))return {error:'Only managers can prepare a browser submission.',status:403} as const;
  if(typeof id!=='string'||!Types.ObjectId.isValid(id))return {error:'Opportunity not found.',status:404} as const;
  const row=await LinkOpportunity.findOne({_id:id,organizationId:viewer.organizationId,dismissedAt:{$exists:false}}).lean();
  const company=row?await getCompanyProfile(viewer,String(row.companyId)):null;
  if(!row||!company)return {error:'Opportunity not found.',status:404} as const;
  if(!['recommended','saved','approved','rejected','submission_rejected'].includes(row.status)||['queued','submitting','uncertain','submitted'].includes(row.submission?.state??''))return {error:'Resolve the existing submission before opening a new filled form.',status:409} as const;
  if(row.submission?.receipt?.handoff && new Date(row.submission.receipt.handoff.expiresAt).getTime()>Date.now())
    return {error:'Continue or close the retained browser first.',status:409} as const;
  const job=await Job.findOne({_id:row.jobId,companyId:row.companyId,organizationId:viewer.organizationId,status:{$nin:['archived','rejected']}}).select('submissionContact linkBuilding design.skill').lean();
  if(!job)return {error:'This responsibility is no longer available.',status:409} as const;
  if(execute){
    if(row.values.listing_cost!=='free'||job.design?.skill!=='link_building'||!row.targetUrl||!isSafePublicHttpsUrl(row.targetUrl))
      return {error:'Automatic submission requires a verified free listing and company URL.',status:409} as const;
    const host=new URL(row.targetUrl).hostname;
    const owned=company.websites.some(site=>{
      try{
        const domain=new URL(site.includes('://')?site:'https://'+site).hostname.replace(/^www\./,'');
        return host===domain||host.endsWith('.'+domain);
      }catch{return false;}
    });
    if(!owned)return {error:'Verify this website in the company profile first.',status:409} as const;
    const identity=await validateSubmissionContact(row.organizationId,row.companyId,job.submissionContact);
    if(!identity.ok)return {error:identity.error,status:409} as const;
  }
  const packet=linkSubmissionPacket(company.name,{opportunityUrl:row.opportunityUrl,targetUrl:row.targetUrl??null,values:row.values,sources:row.sources},job.submissionContact?.email);
  if(!packet.page||!isSafePublicHttpsUrl(packet.page))return {error:'No supported public HTTPS form was saved.',status:400} as const;
  const fields=[...packet.fields,...(packet.separateCopy?[{label:'Description',value:packet.copy}]:[])]
    .filter(field=>field.value&&!/password|secret|token|verification code/i.test(field.label))
    .map(field=>({label:field.label.slice(0,200),value:field.value.slice(0,10000)})).slice(0,40);
  if(execute && row.targetUrl){
    // A verified company URL supersedes stale links from the research draft.
    const website=fields.find(field=>/^(?:company )?website(?: link| url)?$/i.test(field.label));
    if(website)website.value=row.targetUrl;
    else if(fields.length<40)fields.push({label:'Website',value:row.targetUrl});
  }
  const token=randomBytes(32).toString('hex'),expiresAt=new Date(Date.now()+10*60_000);
  const allowRemote=execute&&auto&&['recommended','approved','saved'].includes(row.status);
  await BrowserFillHandoff.create({allowRemote,tokenHash:sha256Hex(token),organizationId:viewer.organizationId,userId:viewer.userId,opportunityId:row._id,expiresAt,...(execute?{executionUrl:packet.page,executionEmail:job.submissionContact?.email}:{}),opportunityVersion:row.updatedAt,packet:{...(execute?{execute:true,target:row.targetUrl,review:job.linkBuilding?.review==='before_submit',email:job.submissionContact?.email}:{}),version:1,title:company.name,url:packet.page,fields}});
  return {url:`https://nucleas.app/desktop/form-fill/index.html${allowRemote?'?auto=1':''}#${token}`} as const;
}
// Mutually exclusive with consumeBrowserFill. No remote authority for ordinary
// fill links, local-only submissions, or any packet already handed to Chrome.
export async function claimWorkerFallback(token:string){
  if(!/^[a-f0-9]{64}$/.test(token))return null;
  const task=await BrowserFillHandoff.findOneAndDelete({
    tokenHash:sha256Hex(token),allowRemote:true,'packet.execute':true,
    expiresAt:{$gt:new Date()},executionHash:{$exists:false}
  }).lean();
  if(!task?.opportunityVersion||!task.executionEmail)return null;
  const viewer=await loadCompanyViewer(task.userId);
  if(!viewer||!isCompanyManager(viewer)||String(viewer.organizationId)!==String(task.organizationId))return null;
  const row=await LinkOpportunity.findOne({_id:task.opportunityId,organizationId:task.organizationId,
    updatedAt:task.opportunityVersion,dismissedAt:{$exists:false},'values.listing_cost':'free',
    status:{$in:['recommended','approved','saved']}}).lean();
  if(!row||!await getCompanyProfile(viewer,String(row.companyId)))return null;
  const route=executionRoute({kind:'listing',intent:'submit',chrome:'absent',remote:true,
    retained:!!row.submission?.receipt?.handoff&&new Date(row.submission.receipt.handoff.expiresAt)>new Date(),
    uncertain:row.submission?.state==='uncertain'});
  if(route!=='worker')return null;
  return {viewer,jobId:String(row.jobId),opportunityId:String(row._id),version:task.opportunityVersion,email:task.executionEmail};
}
export async function consumeBrowserFill(token:unknown){
  if(typeof token!=='string'||!/^[a-f0-9]{64}$/.test(token))return null;
  const secret=randomBytes(32).toString('hex');
  const row=await BrowserFillHandoff.findOneAndUpdate(
    {tokenHash:sha256Hex(token),expiresAt:{$gt:new Date()},executionHash:{$exists:false}},
    {$set:{executionHash:sha256Hex(secret),expiresAt:new Date(Date.now()+30*60_000)},$unset:{packet:1}}
  ).lean();
  if(!row?.packet||executionRoute({kind:'listing',intent:row.packet.execute?'submit':'fill',chrome:'ready',remote:false})!=='extension')return null;
  if(!row.packet.execute)return row.packet;
  return {...row.packet,executionToken:secret};
}

// A capability authorizes only the original manager's one listing. Reserve before
// clicking so a lost browser response can never make the same listing eligible again.
export async function localSubmissionEvent(token:string,event:unknown){
  if(typeof event!=='string'||!['opened','assisted','reserve','received','pending'].includes(event))return false;
  const task=await BrowserFillHandoff.findOne({executionHash:sha256Hex(token),expiresAt:{$gt:new Date()}}).lean();
  if(!task?.executionUrl||!task.opportunityVersion)return false;
  const viewer=await loadCompanyViewer(task.userId);
  if(!viewer||!isCompanyManager(viewer)||String(viewer.organizationId)!==String(task.organizationId))return false;
  const row=await LinkOpportunity.findOne({_id:task.opportunityId,organizationId:task.organizationId,dismissedAt:{$exists:false}}).lean();
  if(!row||!await getCompanyProfile(viewer,String(row.companyId)))return false;
  if(event==='opened'||event==='assisted'){
    // The tab can reload and messages can arrive out of order. Record one start
    // and monotonically remember direct involvement. Never update the listing.
    await LocalListingAttempt.updateOne({_id:task._id},{
      $setOnInsert:{organizationId:task.organizationId,opportunityId:row._id,startedAt:new Date()},
      ...(event==='assisted'?{$set:{assisted:true}}:{}),
    },{upsert:true});
    return true;
  }
  const attemptId=String(task._id);
  if(event!=='reserve'){
    if(row.submission?.attemptId===attemptId&&row.status==='submitted')return true;
    const result=await updateLinkOpportunity(viewer,String(row.jobId),String(row._id),{
      status:'submitted',localReceipt:{attemptId,pending:event==='pending'},
      note:event==='pending'?'Local browser observed submission awaiting approval.':'Local browser observed a listing receipt.',
    });
    return result.ok;
  }
  const job=await Job.findOne({_id:row.jobId,companyId:row.companyId,organizationId:row.organizationId,
    'design.skill':'link_building',status:{$nin:['archived','rejected']}}).select('submissionContact').lean();
  if(!job||job.submissionContact?.email!==task.executionEmail)return false;
  const identity=await validateSubmissionContact(row.organizationId,row.companyId,job.submissionContact);
  if(!identity.ok)return false;
  const url=new URL(task.executionUrl);
  const key=sha256Hex(url.origin+url.pathname.replace(/\/+$/,''));
  const now=new Date();
  const message='Local submission started. Check the directory for a receipt before retrying.';
  try{
    const changed=await LinkOpportunity.updateOne({_id:row._id,updatedAt:task.opportunityVersion,
      status:{$in:['recommended','approved','saved']},'values.listing_cost':'free',
      'submission.state':{$in:[null,'manual','needs_human']},dismissedAt:{$exists:false}},{
      $set:{status:'approved',submission:{state:'uncertain',executor:'local',writeState:'possible',key,attemptId,automatic:false,contact:identity.contact,
        requestedBy:viewer.userId,requestedAt:now,startedAt:now,message}},
      $push:{history:{at:now,status:'approved',note:message,userId:viewer.userId,...(row.submission?{submission:row.submission}:{})}}
    });
    return !!changed.modifiedCount;
  }catch(error){
    if((error as {code?:number}).code===11000)return false;
    throw error;
  }
}
