import {NextRequest,NextResponse} from 'next/server';
import {requireCompanyViewer} from '@/lib/companies/osRouteContext';
import {finishTripoOAuth} from '@/lib/threeD/tripoOAuth';
import { noStoreJson } from '@/lib/api/noStoreJson';
export async function GET(request:NextRequest){
    const viewer=await requireCompanyViewer(request);if(viewer instanceof NextResponse)return viewer;
    try{await finishTripoOAuth(viewer,request.nextUrl.searchParams.get('state')??'',request.nextUrl.searchParams.get('code')??'');
        return new NextResponse('Tripo connected to your Nucleas account. Return to 3D Studio and refresh the connection. Free generation eligibility still needs verification.',{headers:{'Content-Type':'text/plain; charset=utf-8','Cache-Control':'no-store'}});
    }catch{return noStoreJson({error:'Tripo sign-in could not be completed. Return to 3D Studio and connect again.'}, 400);}
}
