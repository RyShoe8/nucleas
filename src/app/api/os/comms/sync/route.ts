import { NextRequest, NextResponse } from 'next/server';
import { requireCompanyViewer } from '@/lib/companies/osRouteContext';
import { sourcesForViewer } from '@/lib/comms/conversations';
import { syncSource } from '@/lib/comms/bluesky/sync';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

/** "Sync now" for every account in the viewer's inboxes. */
export async function POST(request: NextRequest) {
  const viewer = await requireCompanyViewer(request);
  if (viewer instanceof NextResponse) return viewer;
  const ids = await sourcesForViewer(viewer);
  const failed: string[] = [];
  let added = 0;
  for (const id of ids) {
    const outcome = await syncSource(id);
    if (outcome.ok) added += outcome.added;
    else failed.push(outcome.error);
  }
  return NextResponse.json({ synced: ids.length - failed.length, added, failed });
}
