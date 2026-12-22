import { NextRequest, NextResponse } from 'next/server';
import { Types } from 'mongoose';
import { requireCompanyViewer } from '@/lib/companies/osRouteContext';
import { getCompanyProfile, isCompanyManager } from '@/lib/companies/companyProfile';
import { submissionInboxes } from '@/lib/submissions/inboxes';
import { noStoreJson } from '@/lib/api/noStoreJson';

export const dynamic = 'force-dynamic';
export async function GET(request: NextRequest) {
    const viewer = await requireCompanyViewer(request);
    if (viewer instanceof NextResponse) return viewer;
    if (!isCompanyManager(viewer)) return NextResponse.json({ error: 'Only managers can connect submission inboxes.' }, { status: 403 });
    const companyId = request.nextUrl.searchParams.get('companyId') ?? '';
    if (!Types.ObjectId.isValid(companyId) || !await getCompanyProfile(viewer, companyId)) return NextResponse.json({ error: 'Company not found.' }, { status: 404 });
    return noStoreJson({ inboxes: await submissionInboxes(viewer.organizationId, new Types.ObjectId(companyId)) });
}
