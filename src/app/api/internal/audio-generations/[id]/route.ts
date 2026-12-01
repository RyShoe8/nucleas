import {after,NextRequest,NextResponse} from 'next/server';
import connectDB from '@/lib/db/mongodb';
import {authorizeAudio,audioManifest,audioCallback,dispatchCreativeWork} from '@/lib/video/audioGeneration';
export const maxDuration=300;
export const dynamic='force-dynamic';
const headers={'Cache-Control':'private, no-store'};
async function access(request:NextRequest,id:string){await connectDB();const token=request.headers.get('authorization')?.replace(/^Bearer /,'')??'';await authorizeAudio(id,token);return token;}
export async function GET(request:NextRequest,{params}:{params:Promise<{id:string}>}){
  const{id}=await params;try{const token=await access(request,id);return NextResponse.json(await audioManifest(id,token),{headers});}catch{return NextResponse.json({error:'Audio authorization expired or project is unavailable.'},{status:401,headers});}
}
export async function POST(request:NextRequest,{params}:{params:Promise<{id:string}>}){
  const{id}=await params;let token;try{token=await access(request,id);}catch{return NextResponse.json({error:'Audio authorization expired.'},{status:401,headers});}
  try{const reader=request.body?.getReader();if(!reader)throw Error('Missing callback.');const chunks:Uint8Array[]=[];let size=0;while(true){const{done,value}=await reader.read();if(done)break;size+=value.length;if(size>20000){await reader.cancel();throw Error('Audio callback is too large.');}chunks.push(value);}
    const result=await audioCallback(id,token,JSON.parse(Buffer.concat(chunks).toString('utf8')));if('saved'in result||'failed'in result)after(()=>dispatchCreativeWork());return NextResponse.json(result,{headers});
  }catch(error){const message=(error instanceof Error?error.message:'Audio callback rejected.').replace(/https?:\/\/\S+/gi,'[remote resource]').replace(/[a-f0-9]{64}/gi,'[redacted]').slice(0,500);return NextResponse.json({error:message},{status:409,headers});}
}
