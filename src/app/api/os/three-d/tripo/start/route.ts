import {NextRequest,NextResponse} from 'next/server';
import {requireCompanyViewer} from '@/lib/companies/osRouteContext';
import {startTripoOAuth} from '@/lib/threeD/tripoOAuth';
import {getSession} from '@/lib/auth/session';
export async function GET(request:NextRequest){
    if(!await getSession()){
        const response=NextResponse.redirect(new URL('/login',request.url));
        response.cookies.set('connection-login-return','/api/os/three-d/tripo/start',{httpOnly:true,secure:process.env.NODE_ENV==='production',sameSite:'lax',path:'/',maxAge:600});
        response.headers.set('Cache-Control','no-store');return response;
    }
    const viewer=await requireCompanyViewer(request);if(viewer instanceof NextResponse)return viewer;
    try{return NextResponse.redirect(await startTripoOAuth(viewer,request.nextUrl.origin),{headers:{'Cache-Control':'no-store'}});}
    catch{return NextResponse.json({error:'Tripo sign-in could not start. Dynamic client registration must be available for Nucleas. No credits were used.'},{status:502});}
}
