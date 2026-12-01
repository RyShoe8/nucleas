import {NextRequest,NextResponse} from 'next/server';
import connectDB from '@/lib/db/mongodb';
import {VideoFile} from '@/lib/models/VideoStudio';
import {videoStorage,videoUrl} from '@/lib/video/storage';
export async function GET(_request:NextRequest,{params}:{params:Promise<{token:string}>}){
 const{token}=await params;if(!/^[a-f0-9]{64}$/.test(token))return new NextResponse(null,{status:404});await connectDB();
 const file=await VideoFile.findOne({publicToken:token,state:'complete',kind:'render',approvedAt:{$exists:true}}).lean();if(!file)return new NextResponse(null,{status:404});
 const client=await videoStorage(file.organizationId);try{return NextResponse.redirect(await videoUrl(client,String(file.companyId),String(file._id),file.extension),{headers:{'Cache-Control':'no-store','Referrer-Policy':'no-referrer'}});}finally{client.destroy();}
}
