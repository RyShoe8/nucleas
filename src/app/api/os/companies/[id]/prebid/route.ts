import { NextRequest, NextResponse } from 'next/server';
import { requireCompanyViewer } from '@/lib/companies/osRouteContext';
import { reportWindow } from '@/lib/metrics/reportWindow';
import { getPrebidView } from '@/lib/metrics/prebid';
import { noStoreJson } from '@/lib/api/noStoreJson';

/** Header bidding revenue per exchange for a company: ?period=7|14|28|90 or ?start&end, optional ?site and ?exchange. */
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const viewer = await requireCompanyViewer(request);
  if (viewer instanceof NextResponse) return viewer;
  const { id } = await params;
  const q = request.nextUrl.searchParams;
  const period = Number(q.get('period') ?? 7);
  if (![7, 14, 28, 90].includes(period)) return NextResponse.json({ error: 'Choose 7, 14, 28 or 90 days.' }, { status: 400 });
  let range;
  try { range = reportWindow(q.get('start'), q.get('end')); }
  catch (e) { return NextResponse.json({ error: (e as Error).message }, { status: 400 }); }
  const exchange = q.get('exchange');
  if (exchange && !/^[a-z0-9][a-z0-9_.-]{0,63}$/.test(exchange)) return NextResponse.json({ error: 'Unknown exchange.' }, { status: 400 });
  const view = await getPrebidView(viewer, id, { periodDays: range?.periodDays ?? period, through: range?.through, site: q.get('site'), exchange });
  if (!view) return NextResponse.json({ error: 'Company not found' }, { status: 404 });
  return noStoreJson(view);
}
