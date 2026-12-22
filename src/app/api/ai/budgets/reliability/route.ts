import { NextRequest, NextResponse } from 'next/server';
import { requireCompanyViewer } from '@/lib/companies/osRouteContext';
import { aiError } from '@/lib/ai/control/http';
import User from '@/lib/models/User';
import { workReliability } from '@/lib/jobs/workReliability';
import { noStoreJson } from '@/lib/api/noStoreJson';

export const dynamic = 'force-dynamic';
export async function GET(request: NextRequest) {
  try {
    const viewer = await requireCompanyViewer(request);
    if (viewer instanceof NextResponse) return viewer;
    if (viewer.role !== 'Administrator' && !(await User.exists({ _id: viewer.userId, isAdmin: true }))) {
      return NextResponse.json({ error: 'Administrator access required.' }, { status: 403 });
    }
    const now = new Date();
    if(request.nextUrl.searchParams.get('system')==='1'){
      const {IntegrationConnection}=await import('@/lib/models/Integration');
      const {JobRun}=await import('@/lib/models/Job');
      const [connections,expired]=await Promise.all([
        IntegrationConnection.find({organizationId:viewer.organizationId,companyId:{$ne:null},status:{$in:['error','needs_reauth']}}).select('provider status companyId').lean(),
        JobRun.countDocuments({organizationId:viewer.organizationId,status:'running',leaseExpiresAt:{$lt:now}})
      ]);
      return noStoreJson({connections,expired});
    }
    const raw = request.nextUrl.searchParams.get('rollout');
    const rollout = raw ? new Date(raw) : undefined;
    if (rollout && (!Number.isFinite(rollout.getTime()) || rollout >= now || now.getTime() - rollout.getTime() > 16 * 86400000)) {
      return NextResponse.json({ error: 'Choose a release time within the last 16 days.' }, { status: 400 });
    }
    return noStoreJson(await workReliability(viewer.organizationId, now, rollout));
  } catch (error) { return aiError(error); }
}
