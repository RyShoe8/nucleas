import { NextRequest } from 'next/server';
import connectDB from '@/lib/db/mongodb';
import {dispatchCreativeWork} from '@/lib/video/audioGeneration';
import {prepareNextLaunchPromo} from '@/lib/video/launchPromo';
import { noStoreJson } from '@/lib/api/noStoreJson';
import { cronDenied } from '@/lib/security/bearer';
export const maxDuration=300;
export async function GET(request:NextRequest){
  const denied = cronDenied(request);
  if (denied) return denied;
  await connectDB();await prepareNextLaunchPromo();return noStoreJson(await dispatchCreativeWork());
}
