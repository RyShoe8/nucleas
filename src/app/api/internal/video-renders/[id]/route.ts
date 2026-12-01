import {dispatchCreativeWork} from '@/lib/video/audioGeneration';
import {after,NextRequest,NextResponse} from 'next/server';
import connectDB from '@/lib/db/mongodb';
import {authorizeVideoRender,videoRenderManifest,videoRenderCallback} from '@/lib/video/background';
export const dynamic='force-dynamic';
export const maxDuration=300;
const headers={'Cache-Control':'private, no-store'};
async function access(request:NextRequest,id:string){
  await connectDB();const token=request.headers.get('authorization')?.replace(/^Bearer /,'')??'';
  await authorizeVideoRender(id,token);return token;
}
export async function GET(request:NextRequest,{params}:{params:Promise<{id:string}>}){
  const{id}=await params;let token;try{token=await access(request,id);}catch{return NextResponse.json({error:'Render authorization expired.'},{status:401,headers});}
  try{return NextResponse.json(await videoRenderManifest(id,token),{headers});}catch{return NextResponse.json({error:'Saved render inputs are unavailable.'},{status:409,headers});}
}
export async function POST(request:NextRequest,{params}:{params:Promise<{id:string}>}){
  const{id}=await params;let token;try{token=await access(request,id);}catch{return NextResponse.json({error:'Render authorization expired.'},{status:401,headers});}
  const reader=request.body?.getReader();if(!reader)return NextResponse.json({error:'Missing callback.'},{status:400});
  const chunks:Uint8Array[]=[];let size=0;
  while(true){const{done,value}=await reader.read();if(done)break;size+=value.length;if(size>4_500_000){await reader.cancel();return NextResponse.json({error:'Callback too large.'},{status:413});}chunks.push(value);}
  try{
    const result=await videoRenderCallback(id,token,JSON.parse(Buffer.concat(chunks).toString('utf8')));
    if('completed'in result||'failed'in result)after(()=>dispatchCreativeWork());
    return NextResponse.json(result,{headers});
  }catch(error){
    // The worker saves this reason on the run. Keep useful edit/review failures without signed URLs or tokens.
    const message=error instanceof Error?error.message:'Render callback was rejected. It may have been cancelled or replaced.';
    const safe=message.replace(/(?:https?|mongodb(?:\+srv)?):\/\/\S+/gi,'[remote resource]').replace(/[a-f0-9]{64}/gi,'[redacted]').slice(0,1000);
    return NextResponse.json({error:safe},{status:409,headers});
  }
}
