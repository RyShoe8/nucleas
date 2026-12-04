import { NextRequest, NextResponse } from 'next/server';
import { Types } from 'mongoose';
import { requireCompanyViewer } from '@/lib/companies/osRouteContext';
import { issueReportingAccess, reportingCompany } from '@/lib/metrics/reportingAccess';
import ReportingAccess from '@/lib/models/ReportingAccess';

type Context = { params: Promise<{ id: string }> };
const headers = { 'Cache-Control': 'private, no-store' };
async function context(request: NextRequest, params: Context['params']) {
  const viewer = await requireCompanyViewer(request);
  if (viewer instanceof NextResponse) return viewer;
  const { id } = await params;
  if (!await reportingCompany(viewer, id)) return NextResponse.json({ error: 'Not found' }, { status: 404, headers });
  return { viewer, id };
}
export async function GET(request: NextRequest, { params }: Context) {
  const ctx = await context(request, params);
  if (ctx instanceof NextResponse) return ctx;
  const grants = await ReportingAccess.find({ organizationId: ctx.viewer.organizationId, companyId: ctx.id })
    .select('site prefix expiresAt revokedAt createdAt').sort({ createdAt: -1 }).lean();
  return NextResponse.json({ grants }, { headers });
}
export async function POST(request: NextRequest, { params }: Context) {
  if (request.headers.get('origin') !== request.nextUrl.origin) return NextResponse.json({ error: 'Invalid origin' }, { status: 403, headers });
  const ctx = await context(request, params);
  if (ctx instanceof NextResponse) return ctx;
  const body = await request.json().catch(() => null);
  const grant = await issueReportingAccess(ctx.viewer, ctx.id, body?.site);
  return grant ? NextResponse.json(grant, { status: 201, headers }) : NextResponse.json({ error: 'Choose a website belonging to this company' }, { status: 400, headers });
}
export async function DELETE(request: NextRequest, { params }: Context) {
  if (request.headers.get('origin') !== request.nextUrl.origin) return NextResponse.json({ error: 'Invalid origin' }, { status: 403, headers });
  const ctx = await context(request, params);
  if (ctx instanceof NextResponse) return ctx;
  const body = await request.json().catch(() => null);
  if (!Types.ObjectId.isValid(body?.id ?? '')) return NextResponse.json({ error: 'Invalid credential ID' }, { status: 400, headers });
  const result = await ReportingAccess.updateOne({ _id: body.id, organizationId: ctx.viewer.organizationId, companyId: ctx.id, revokedAt: { $exists: false } }, { $set: { revokedAt: new Date() } });
  return NextResponse.json({ revoked: result.modifiedCount === 1 }, { headers });
}
