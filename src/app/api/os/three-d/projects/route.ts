import {NextRequest,NextResponse} from 'next/server';
import {requireCompanyViewer} from '@/lib/companies/osRouteContext';
import {ThreeDProject} from '@/lib/models/ThreeDProject';
import {threeDScope,createThreeDProject,startThreeDUpload,completeThreeDUpload,readThreeDProject,reviewThreeDProject} from '@/lib/threeD/projects';
import { noStoreJson } from '@/lib/api/noStoreJson';
export const maxDuration=120;
const headers={'Cache-Control':'private, no-store'};
export async function GET(request:NextRequest){
    const viewer=await requireCompanyViewer(request);if(viewer instanceof NextResponse)return viewer;
    const company=request.nextUrl.searchParams.get('companyId')??'',id=request.nextUrl.searchParams.get('id');
    try{return noStoreJson(id?await readThreeDProject(viewer,company,id,request.nextUrl.searchParams.get('versionId')??undefined):{projects:await ThreeDProject.find(await threeDScope(viewer,company)).select('title revision review updatedAt').sort({updatedAt:-1}).limit(100).lean()});}
    catch{return noStoreJson({error:'Project unavailable.'}, 404);}
}
export async function POST(request:NextRequest){
    const viewer=await requireCompanyViewer(request);if(viewer instanceof NextResponse)return viewer;
    if(request.headers.get('origin')!==request.nextUrl.origin)return NextResponse.json({error:'Invalid request origin.'},{status:403});
    const reader=request.body?.getReader();if(!reader)return NextResponse.json({error:'Missing request.'},{status:400});
    const chunks:Uint8Array[]=[];let size=0;
    while(true){const {value,done}=await reader.read();if(done)break;size+=value.length;if(size>8192){await reader.cancel();return NextResponse.json({error:'Request too large.'},{status:413});}chunks.push(value);}
    const company=request.nextUrl.searchParams.get('companyId')??'';
    try{const {action,...data}=JSON.parse(Buffer.concat(chunks).toString('utf8'));
        const result=action==='create'?await createThreeDProject(viewer,company,data.title):action==='upload'?await startThreeDUpload(viewer,company,data):action==='complete'?await completeThreeDUpload(viewer,company,data.id):action==='review'?await reviewThreeDProject(viewer,company,data):null;
        if(!result)throw Error('Unknown operation.');return noStoreJson(result);
    }catch(error){return noStoreJson({error:error instanceof Error?error.message:'Save failed.'}, 422);}
}
