import {NextRequest,NextResponse} from 'next/server';
import connectDB from '@/lib/db/mongodb';
import {dispatchCreativeWork} from '@/lib/video/audioGeneration';
export const maxDuration=60;
export async function GET(request:NextRequest){
  const secret=process.env.CRON_SECRET?.trim();if(!secret||request.headers.get('authorization')!==`Bearer ${secret}`)return NextResponse.json({error:'Unauthorized'},{status:401});
  await connectDB();return NextResponse.json(await dispatchCreativeWork(),{headers:{'Cache-Control':'no-store'}});
}
