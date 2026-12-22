import {NextRequest,NextResponse} from 'next/server';
import {requireCompanyViewer} from '@/lib/companies/osRouteContext';
import {ThreeDAccount} from '@/lib/models/ThreeDAccount';
import {disconnectTripo} from '@/lib/threeD/tripoOAuth';
import {discoverTripo} from '@/lib/threeD/tripoMcp';
import { noStoreJson } from '@/lib/api/noStoreJson';
export async function GET(request:NextRequest){
    const viewer=await requireCompanyViewer(request);if(viewer instanceof NextResponse)return viewer;
    const account=await ThreeDAccount.findOne({organizationId:viewer.organizationId,userId:viewer.userId,provider:'tripo'}).select('connectedAt expiresAt toolNames toolsCheckedAt').lean();
    return noStoreJson({connected:!!account,connectedAt:account?.connectedAt,tools:account?.toolNames??[],toolsCheckedAt:account?.toolsCheckedAt,freeCapacity:'unverified',generationEnabled:false});
}
export async function POST(request:NextRequest){
    const viewer=await requireCompanyViewer(request);if(viewer instanceof NextResponse)return viewer;
    if(request.headers.get('origin')!==request.nextUrl.origin)return NextResponse.json({error:'Invalid request origin.'},{status:403});
    try{return noStoreJson(await discoverTripo(viewer));}catch(e){return NextResponse.json({error:e instanceof Error?e.message:'Discovery failed.'},{status:502});}
}
export async function DELETE(request:NextRequest){
    const viewer=await requireCompanyViewer(request);if(viewer instanceof NextResponse)return viewer;
    if(request.headers.get('origin')!==request.nextUrl.origin)return NextResponse.json({error:'Invalid request origin.'},{status:403});
    return noStoreJson(await disconnectTripo(viewer));
}
