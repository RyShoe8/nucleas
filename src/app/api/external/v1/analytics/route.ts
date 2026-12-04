import { NextRequest, NextResponse } from 'next/server';
import connectDB from '@/lib/db/mongodb';
import { authenticateReportingAccess } from '@/lib/metrics/reportingAccess';
import { getCompanyProfile } from '@/lib/companies/companyProfile';
import { siteKey } from '@/lib/companies/productionDomain';
import { MetricSiteSnapshot } from '@/lib/models/Metric';
import { publisherMetrics, publisherReport } from '@/lib/metrics/publisherReport';

export const runtime = 'nodejs';
const headers = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' };
export async function GET(request: NextRequest) {
  // The credential fixes company AND website. Callers cannot select another tenant.
  if ([...request.nextUrl.searchParams.keys()].some(key => key !== 'days')) return NextResponse.json({ error: 'Only days is supported' }, { status: 400, headers });
  const days = Number(request.nextUrl.searchParams.get('days') ?? 28);
  if (![7, 28, 90].includes(days)) return NextResponse.json({ error: 'Choose 7, 28, or 90 days' }, { status: 400, headers });
  if (!/^Bearer nra_[A-Za-z0-9_-]{43}$/.test(request.headers.get('authorization') ?? '')) return NextResponse.json({ error: 'Invalid reporting credential' }, { status: 401, headers });
  try {
    await connectDB();
    const grant = await authenticateReportingAccess(request.headers.get('authorization'));
    if (!grant) return NextResponse.json({ error: 'Invalid or expired reporting credential' }, { status: 401, headers });
    const companyId = String(grant.companyId);
    // Re-resolve the company, so archived companies and removed websites stop publishing immediately.
    const company = await getCompanyProfile({ organizationId: grant.organizationId, userId: String(grant.createdBy), role: 'Administrator', employeeId: null }, companyId);
    if (!company || ![company.domain, ...company.websites].some(value => siteKey(value) === grant.site)) return NextResponse.json({ error: 'Reporting access unavailable' }, { status: 403, headers });
    const now = new Date();
    const window = publisherReport(companyId, grant.site, days, [], now);
    const rows = await MetricSiteSnapshot.find({ organizationId: grant.organizationId, companyId: grant.companyId, site: grant.site,
      metricKey: { $in: publisherMetrics }, date: { $gte: window.period.previousStart, $lte: window.period.end } })
      .select('metricKey date value updatedAt -_id').lean();
    return NextResponse.json(publisherReport(companyId, grant.site, days, rows, now), { headers });
  } catch {
    return NextResponse.json({ error: 'Reporting temporarily unavailable' }, { status: 503, headers });
  }
}
