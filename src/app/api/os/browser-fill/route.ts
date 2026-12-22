import {NextRequest,NextResponse} from 'next/server';
import {requireCompanyViewer} from '@/lib/companies/osRouteContext';
import {createBrowserFill} from '@/lib/submissions/browserFill';
import { noStoreJson } from '@/lib/api/noStoreJson';
export async function POST(request:NextRequest){
  const viewer=await requireCompanyViewer(request);if(viewer instanceof NextResponse)return viewer;
  const body=await request.json().catch(()=>null);
  const result=await createBrowserFill(viewer,body?.opportunityId,body?.execute===true,body?.auto===true);
  return noStoreJson(result, 'error'in result?result.status:200);
}
