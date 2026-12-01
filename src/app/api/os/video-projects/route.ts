import { after,NextRequest,NextResponse } from 'next/server';
import { z } from 'zod';
import { requireCompanyViewer } from '@/lib/companies/osRouteContext';
import { VideoProject,VideoFile } from '@/lib/models/VideoStudio';
import { companyVideo,inspectVideoProject,videoScope,createVideoProject,startVideoUpload,completeVideoUpload,getVideoFileUrl,approveVideoRender,getVideoProject,listStudioProjects } from '@/lib/video/projects';
export const maxDuration=300;
export const dynamic='force-dynamic';
const headers={'Cache-Control':'private, no-store'};
export async function GET(request:NextRequest){
  const viewer=await requireCompanyViewer(request);if(viewer instanceof NextResponse)return viewer;
  const company=request.nextUrl.searchParams.get('companyId')??'';
  try{const id=request.nextUrl.searchParams.get('id'),fileId=request.nextUrl.searchParams.get('fileId');
    const studio=request.nextUrl.searchParams.get('studio');
    if(!id&&!fileId&&(studio==='audio'||studio==='video')){
      return NextResponse.json({projects:await listStudioProjects(viewer,company,studio)},{headers});
    }
    if(request.nextUrl.searchParams.get('library')){const scope=await videoScope(viewer,company);return NextResponse.json({files:await VideoFile.find({...scope,kind:'render',state:'complete'}).select('name projectId createdAt').sort({createdAt:-1}).limit(100).lean()},{headers});}
    if(fileId&&request.nextUrl.searchParams.get('download')){const file=await getVideoFileUrl(viewer,company,fileId);return NextResponse.redirect(file.url,{status:302,headers});}
    return NextResponse.json(fileId?await getVideoFileUrl(viewer,company,fileId):id?await inspectVideoProject(viewer,company,id):await companyVideo(viewer,company,{}),{headers});
  }catch{return NextResponse.json({error:'Video project or file not found.'},{status:404,headers});}
}
export async function POST(request:NextRequest){
  const viewer=await requireCompanyViewer(request);if(viewer instanceof NextResponse)return viewer;
  const company=request.nextUrl.searchParams.get('companyId')??'';
  // Bounded metadata only; media go directly to private Rogly storage.
  const reader=request.body?.getReader();if(!reader)return NextResponse.json({error:'Missing request.'},{status:400});
  const chunks:Uint8Array[]=[];let size=0;
  while(true){const{done,value}=await reader.read();if(done)break;size+=value.length;if(size>40000){await reader.cancel();return NextResponse.json({error:'Request too large.'},{status:413});}chunks.push(value);}
  try{const{action,...data}=JSON.parse(Buffer.concat(chunks).toString('utf8'));let result;
    if(action==='create')result=await createVideoProject(viewer,company,data);
    else if(action==='upload')result=await startVideoUpload(viewer,company,data);
    else if(action==='complete')result=await completeVideoUpload(viewer,company,data.id);
    else if(action==='approve')result=await approveVideoRender(viewer,company,data.id,data.checks);
    else if(action==='prepare-publishing'){const {prepareVideoPublishing}=await import('@/lib/video/delivery');result=await prepareVideoPublishing(viewer,company,data.id,data.channels);}
    else if(action==='share'||action==='revoke-share'){const {shareVideo}=await import('@/lib/video/delivery');result=await shareVideo(viewer,company,data.id,action==='revoke-share');}
    else if(action==='import-render'){const {importVideoRender}=await import('@/lib/video/imports');result=await importVideoRender(viewer,company,data.id,data.fileId);}
    else if(action==='render'||action==='produce'){
      const {enqueueVideoRender,dispatchVideoRenders}=await import('@/lib/video/background');
      result=await enqueueVideoRender(viewer,company,data.id,action==='produce'?data.options??{}:undefined);after(()=>dispatchVideoRenders());
    }else if(action==='cancel-render'){
      const {cancelVideoRender}=await import('@/lib/video/background');result=await cancelVideoRender(viewer,company,data.id);
    }
    else if(action==='direct'){
      const input=z.object({id:z.string(),revision:z.number().int().min(0)}).strict().parse(data);
      const {directVideoEdit}=await import('@/lib/video/director');
      result=await directVideoEdit(viewer,company,input.id,input.revision,request.signal);
    }
    else if(action==='brief'){
      const input=z.object({id:z.string(),revision:z.number().int().min(0),brief:z.string().max(6000)}).strict().parse(data);
      const project=await getVideoProject(viewer,company,input.id);
      if(project.revision!==input.revision)throw Error('The project changed. Reopen it first.');
      const changed=await VideoProject.updateOne({_id:project._id,organizationId:viewer.organizationId,companyId:company,revision:input.revision},{$set:{brief:input.brief},$unset:{proposal:1}});
      if(!changed.matchedCount)throw Error('The project changed. Reopen it first.');
      result={saved:true};
    }else if(action==='inspection'){
      const input=z.object({id:z.string(),revision:z.number().int(),inspection:z.string().max(24000)}).strict().parse(data);
      await getVideoProject(viewer,company,input.id);
      const scope=await videoScope(viewer,company);
      const changed=await VideoProject.updateOne({...scope,_id:input.id,revision:input.revision},{$set:{inspection:input.inspection}});
      if(!changed.matchedCount)throw Error('The project changed. Reopen it first.');result={saved:true};
    }else throw Error('Unknown video action.');
    return NextResponse.json(result,{headers});
  }catch(error){const message=error instanceof z.ZodError?'Invalid video request.':error instanceof Error?error.message:'Video operation failed.';return NextResponse.json({error:message},{status:422,headers});}
}
