import {after,NextRequest,NextResponse} from 'next/server';
import {z} from 'zod';
import {requireCompanyViewer} from '@/lib/companies/osRouteContext';
import {getVideoProject} from '@/lib/video/projects';
import {actOnAudio,audioCapabilities,dispatchCreativeWork,enqueueAudio,listAudio} from '@/lib/video/audioGeneration';
import {draftNarration} from '@/lib/video/audioDirector';
export const maxDuration=300;
export const dynamic='force-dynamic';
const headers={'Cache-Control':'private, no-store'};
export async function GET(request:NextRequest){
  const viewer=await requireCompanyViewer(request);if(viewer instanceof NextResponse)return viewer;
  const companyId=request.nextUrl.searchParams.get('companyId')??'',projectId=request.nextUrl.searchParams.get('projectId')??'';
  try{await getVideoProject(viewer,companyId,projectId);return NextResponse.json(request.nextUrl.searchParams.has('health')?await audioCapabilities():{runs:await listAudio(viewer,companyId,projectId,request.nextUrl.searchParams.get('runId')??undefined)},{headers});}
  catch{return NextResponse.json({error:'Audio project not found.'},{status:404,headers});}
}
export async function POST(request:NextRequest){
  const viewer=await requireCompanyViewer(request);if(viewer instanceof NextResponse)return viewer;
  const companyId=request.nextUrl.searchParams.get('companyId')??'',projectId=request.nextUrl.searchParams.get('projectId')??'';
  try{
    await getVideoProject(viewer,companyId,projectId);
    const reader=request.body?.getReader();if(!reader)throw Error('Missing audio request.');const chunks:Uint8Array[]=[];let size=0;
    while(true){const{done,value}=await reader.read();if(done)break;size+=value.length;if(size>16000){await reader.cancel();throw Error('Audio request is too large.');}chunks.push(value);}
    const input=JSON.parse(Buffer.concat(chunks).toString('utf8'));let result;
    if(input.action==='generate'){result=await enqueueAudio(viewer,companyId,projectId,input.request);after(()=>dispatchCreativeWork());}
    else if(input.action==='draft-script'){const data=z.object({brief:z.string().trim().min(3).max(2400),duration:z.number().min(5).max(120)}).parse(input);result=await draftNarration(viewer,companyId,data.brief,data.duration);}
    else if(['accept','reject','cancel'].includes(input.action)){result=await actOnAudio(viewer,companyId,input.id,input.action,input.data,projectId);after(()=>dispatchCreativeWork());}
    else throw Error('Unknown audio action.');return NextResponse.json(result,{headers});
  }catch(error){return NextResponse.json({error:error instanceof z.ZodError?error.issues.map(i=>i.message).join(' '):error instanceof Error?error.message:'Audio request failed.'},{status:422,headers});}
}
