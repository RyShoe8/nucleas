import 'server-only';
import {createHash,randomBytes} from 'node:crypto';
import {Types} from 'mongoose';
import {getCompanyProfile,isCompanyManager,type CompanyViewer} from '@/lib/companies/companyProfile';
import {Job} from '@/lib/models/Job';
import {LinkOpportunity} from '@/lib/models/LinkOpportunity';
import {BrowserFillHandoff} from '@/lib/models/BrowserFillHandoff';
import {linkSubmissionPacket} from '@/lib/jobs/linkSubmission';
import {isSafePublicHttpsUrl} from '@/lib/ai/tools/ssrf';

const hash=(token:string)=>createHash('sha256').update(token).digest('hex');
export async function createBrowserFill(viewer:CompanyViewer,id:unknown){
  if(!isCompanyManager(viewer))return {error:'Only managers can prepare a browser submission.',status:403} as const;
  if(typeof id!=='string'||!Types.ObjectId.isValid(id))return {error:'Opportunity not found.',status:404} as const;
  const row=await LinkOpportunity.findOne({_id:id,organizationId:viewer.organizationId,dismissedAt:{$exists:false}}).lean();
  const company=row?await getCompanyProfile(viewer,String(row.companyId)):null;
  if(!row||!company)return {error:'Opportunity not found.',status:404} as const;
  if(!['recommended','saved','approved','rejected','submission_rejected'].includes(row.status)||['queued','submitting','uncertain','submitted'].includes(row.submission?.state??''))return {error:'Resolve the existing submission before opening a new filled form.',status:409} as const;
  const job=await Job.findOne({_id:row.jobId,companyId:row.companyId,organizationId:viewer.organizationId,status:{$nin:['archived','rejected']}}).select('submissionContact').lean();
  if(!job)return {error:'This responsibility is no longer available.',status:409} as const;
  const packet=linkSubmissionPacket(company.name,{opportunityUrl:row.opportunityUrl,targetUrl:row.targetUrl??null,values:row.values,sources:row.sources},job.submissionContact?.email);
  if(!packet.page||!isSafePublicHttpsUrl(packet.page))return {error:'No supported public HTTPS form was saved.',status:400} as const;
  const fields=[...packet.fields,...(packet.separateCopy?[{label:'Description',value:packet.copy}]:[])]
    .filter(field=>field.value&&!/password|secret|token|verification code/i.test(field.label))
    .map(field=>({label:field.label.slice(0,200),value:field.value.slice(0,10000)})).slice(0,40);
  const token=randomBytes(32).toString('hex'),expiresAt=new Date(Date.now()+10*60_000);
  await BrowserFillHandoff.create({tokenHash:hash(token),organizationId:viewer.organizationId,userId:viewer.userId,opportunityId:row._id,expiresAt,packet:{version:1,title:company.name,url:packet.page,fields}});
  return {url:`https://nucleas.app/desktop/form-fill/index.html#${token}`} as const;
}
export async function consumeBrowserFill(token:unknown){
  if(typeof token!=='string'||!/^[a-f0-9]{64}$/.test(token))return null;
  const row=await BrowserFillHandoff.findOneAndDelete({tokenHash:hash(token),expiresAt:{$gt:new Date()}}).lean();
  return row?.packet??null;
}
