import {requestLinkSubmission,executeLinkSubmission} from '@/lib/jobs/linkSubmissionService';
import {after,NextRequest,NextResponse} from 'next/server';
import connectDB from '@/lib/db/mongodb';
import {claimWorkerFallback,consumeBrowserFill,localSubmissionEvent} from '@/lib/submissions/browserFill';
export const maxDuration=300;
export async function POST(request:NextRequest){
  const body=await request.json().catch(()=>null);
  if(typeof body?.token!=='string'||!/^[a-f0-9]{64}$/.test(body.token))return NextResponse.json({error:'Invalid browser handoff.'},{status:400});
  await connectDB();
  if(body.event==='extension_absent'){
    const task=await claimWorkerFallback(body.token);
    if(!task)return NextResponse.json({error:'Handoff expired, changed or already claimed. Check the entry in Nucleas before retrying.'},{status:409});
    const queued=await requestLinkSubmission(task.viewer,task.jobId,task.opportunityId,{version:task.version,email:task.email});
    if(!queued.ok)return NextResponse.json({error:queued.error},{status:queued.status});
    after(()=>executeLinkSubmission(queued.opportunityId));
    return NextResponse.json({queued:true},{headers:{'Cache-Control':'no-store'}});
  }
  if(body.event!==undefined){
    const ok=await localSubmissionEvent(body.token,body.event);
    return NextResponse.json({ok},{status:ok?200:409,headers:{'Cache-Control':'no-store'}});
  }
  const packet=await consumeBrowserFill(body.token);
  return NextResponse.json(packet??{error:'This handoff expired or was already opened. Return to Nucleas and open the filled form again.'},{status:packet?200:410,headers:{'Cache-Control':'no-store','Referrer-Policy':'no-referrer'}});
}
