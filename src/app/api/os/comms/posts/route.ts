import { NextRequest, NextResponse } from 'next/server';
import { requireCompanyViewer } from '@/lib/companies/osRouteContext';
import { listPosts } from '@/lib/comms/conversations';

export const dynamic = 'force-dynamic';

/** Our published posts with stats and open/unread comment counts. */
export async function GET(request: NextRequest) {
  const viewer = await requireCompanyViewer(request);
  if (viewer instanceof NextResponse) return viewer;
  const p = request.nextUrl.searchParams;
  return NextResponse.json({ posts: await listPosts(viewer, { inboxId: p.get('inboxId') ?? undefined, before: p.get('before') ?? undefined }) }, { headers: { 'Cache-Control': 'no-store' } });
}
