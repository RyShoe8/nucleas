import {NextRequest,NextResponse} from 'next/server';
import connectDB from '@/lib/db/mongodb';
import {cleanupVideoStorage} from '@/lib/video/cleanup';
import {cleanupThreeDStorage} from '@/lib/threeD/cleanup';
export const maxDuration=300;
export async function GET(request:NextRequest){
  const secret=process.env.CRON_SECRET?.trim();
  if(!secret||request.headers.get('authorization')!==`Bearer ${secret}`)return NextResponse.json({error:'Unauthorized'},{status:401});
  await connectDB();const video=await cleanupVideoStorage();const threeD=await cleanupThreeDStorage();return NextResponse.json({...video,threeD},{headers:{'Cache-Control':'no-store'}});
}
