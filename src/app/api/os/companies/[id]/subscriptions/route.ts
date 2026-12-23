import { NextRequest, NextResponse } from 'next/server';
import { requireCompanyViewer } from '@/lib/companies/osRouteContext';
import { reportWindow } from '@/lib/metrics/reportWindow';
import { getSubscriptionView } from '@/lib/metrics/subscriptions';
import { noStoreJson } from '@/lib/api/noStoreJson';

/** Subscription revenue and balances per product and plan: ?period=7|14|28|90 or ?start&end. */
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
  const view = await getSubscriptionView(viewer, id, { periodDays: range?.periodDays ?? period, through: range?.through });
  if (!view) return NextResponse.json({ error: 'Company not found' }, { status: 404 });
  return noStoreJson(view === 'not_connected' ? { view: null } : { view });
}
