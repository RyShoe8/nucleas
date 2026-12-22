import { NextRequest } from 'next/server';
import connectDB from '@/lib/db/mongodb';
import {cleanupVideoStorage} from '@/lib/video/cleanup';
import {cleanupThreeDStorage} from '@/lib/threeD/cleanup';
import { noStoreJson } from '@/lib/api/noStoreJson';
import { cronDenied } from '@/lib/security/bearer';
export const maxDuration=300;
export async function GET(request:NextRequest){
  const denied = cronDenied(request);
  if (denied) return denied;
  await connectDB();const video=await cleanupVideoStorage();const threeD=await cleanupThreeDStorage();return noStoreJson({...video,threeD});
}
