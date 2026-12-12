import {NextRequest,NextResponse} from 'next/server';
import connectDB from '@/lib/db/mongodb';
import {dispatchCreativeWork} from '@/lib/video/audioGeneration';
import {prepareNextLaunchPromo} from '@/lib/video/launchPromo';
export const maxDuration=300;
export async function GET(request:NextRequest){
  const secret=process.env.CRON_SECRET?.trim();if(!secret||request.headers.get('authorization')!==`Bearer ${secret}`)return NextResponse.json({error:'Unauthorized'},{status:401});
  await connectDB();await prepareNextLaunchPromo();return NextResponse.json(await dispatchCreativeWork(),{headers:{'Cache-Control':'no-store'}});
}
