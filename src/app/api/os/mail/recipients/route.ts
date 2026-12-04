import { NextRequest,NextResponse } from 'next/server';
import { requireCompanyViewer } from '@/lib/companies/osRouteContext';
import { listOrgPeople } from '@/lib/publishing/notify';
import { canUseMail } from '@/lib/mail/accounts';
export async function GET(request:NextRequest){
 const viewer=await requireCompanyViewer(request);if(viewer instanceof NextResponse)return viewer;
 if(!canUseMail(viewer))return NextResponse.json({error:'Mail access is required.'},{status:403});
 return NextResponse.json({people:await listOrgPeople(viewer.organizationId)},{headers:{'Cache-Control':'no-store'}});
}
