import {NextRequest,NextResponse} from 'next/server';
import {Types} from 'mongoose';
import {requireCompanyViewer} from '@/lib/companies/osRouteContext';
import {getCompanyProfile,isCompanyManager} from '@/lib/companies/companyProfile';
import {Job,JobRun} from '@/lib/models/Job';
import {queueLaunchPromo} from '@/lib/video/launchPromo';

export async function POST(request:NextRequest,{params}:{params:Promise<{id:string}>}){
  const viewer=await requireCompanyViewer(request);
  if(viewer instanceof NextResponse)return viewer;
  if(!isCompanyManager(viewer))return NextResponse.json({error:'Manager access required.'},{status:403});
  const {id}=await params;
  const {runId}=await request.json();
  if(!Types.ObjectId.isValid(id)||!Types.ObjectId.isValid(runId))return NextResponse.json({error:'Invalid sample.'},{status:400});
  const job=await Job.findOne({_id:id,organizationId:viewer.organizationId,'publishing.source.publishedGames':true}).lean();
  if(!job || !await getCompanyProfile(viewer,String(job.companyId)))return NextResponse.json({error:'Campaign unavailable.'},{status:404});
  const run=await JobRun.findOne({_id:runId,organizationId:job.organizationId,jobId:job._id,dryRun:true}).lean();
  const url=run?.output?.records?.[0]?.values?.target_url;
  if(typeof url!=='string'||!/^https:\/\/(?:www\.)?playbound\.club\/games\/[a-z0-9-]+\/?$/i.test(url))return NextResponse.json({error:'This sample has no published game.'},{status:409});
  const title=run?.output?.summary?.match(/^Preview using “(.+?)”\./)?.[1] || url.split('/').filter(Boolean).at(-1)!.replaceAll('-',' ');
  return NextResponse.json({projectId:await queueLaunchPromo(job,title,url)});
}
