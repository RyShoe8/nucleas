import { after, NextRequest } from 'next/server';
import connectDB from '@/lib/db/mongodb';
import {authorizeAudio,audioManifest,audioCallback,dispatchCreativeWork} from '@/lib/video/audioGeneration';
import { noStoreJson } from '@/lib/api/noStoreJson';
export const maxDuration=300;
export const dynamic='force-dynamic';
const headers={'Cache-Control':'private, no-store'};
async function access(request:NextRequest,id:string){await connectDB();const token=request.headers.get('authorization')?.replace(/^Bearer /,'')??'';await authorizeAudio(id,token);return token;}
export async function GET(request:NextRequest,{params}:{params:Promise<{id:string}>}){
  const{id}=await params;try{const token=await access(request,id);return noStoreJson(await audioManifest(id,token));}catch{return noStoreJson({error:'Audio authorization expired or project is unavailable.'}, 401);}
}
export async function POST(request:NextRequest,{params}:{params:Promise<{id:string}>}){
  const{id}=await params;let token;try{token=await access(request,id);}catch{return noStoreJson({error:'Audio authorization expired.'}, 401);}
  try{const reader=request.body?.getReader();if(!reader)throw Error('Missing callback.');const chunks:Uint8Array[]=[];let size=0;while(true){const{done,value}=await reader.read();if(done)break;size+=value.length;if(size>20000){await reader.cancel();throw Error('Audio callback is too large.');}chunks.push(value);}
    const result=await audioCallback(id,token,JSON.parse(Buffer.concat(chunks).toString('utf8')));if('saved'in result||'failed'in result)after(()=>dispatchCreativeWork());return noStoreJson(result);
  }catch(error){const message=(error instanceof Error?error.message:'Audio callback rejected.').replace(/https?:\/\/\S+/gi,'[remote resource]').replace(/[a-f0-9]{64}/gi,'[redacted]').slice(0,500);return noStoreJson({error:message}, 409);}
}
