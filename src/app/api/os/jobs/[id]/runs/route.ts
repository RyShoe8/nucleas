import { NextRequest, NextResponse } from 'next/server';
import { Types } from 'mongoose';
import { requireCompanyViewer } from '@/lib/companies/osRouteContext';
import { getCompanyProfile } from '@/lib/companies/companyProfile';
import { Job, JobRun } from '@/lib/models/Job';
import { noStoreJson } from '@/lib/api/noStoreJson';

/** A bounded history index; full evidence is fetched only for the selected run. */
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
    const viewer = await requireCompanyViewer(request); if (viewer instanceof NextResponse) return viewer;
    const { id } = await params;
    const before = request.nextUrl.searchParams.get('before');
    if (!Types.ObjectId.isValid(id) || (before && !Types.ObjectId.isValid(before))) return NextResponse.json({ error: 'Invalid work or history cursor.' }, { status: 400 });
    const job = await Job.findOne({ _id: id, organizationId: viewer.organizationId }).select('companyId').lean();
    if (!job || !await getCompanyProfile(viewer, String(job.companyId))) return NextResponse.json({ error: 'Work not found.' }, { status: 404 });
    const rows = await JobRun.find({ jobId: id, organizationId: viewer.organizationId, ...(before ? { _id: { $lt: new Types.ObjectId(before) } } : {}) }).sort({ _id: -1 }).limit(21).select('status dryRun startedAt error output.summary').lean();
    return noStoreJson({ runs: rows.slice(0, 20).map(r => ({ id: String(r._id), status: r.status, dryRun: r.dryRun, startedAt: r.startedAt, summary: r.error || r.output?.summary || 'Run details' })), next: rows.length > 20 ? String(rows[19]._id) : null });
}
