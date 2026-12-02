import { NextRequest, NextResponse } from 'next/server';
import { requireCompanyViewer } from '@/lib/companies/osRouteContext';
import { removeSource } from '@/lib/comms/inboxes';

export const dynamic = 'force-dynamic';
type Context = { params: Promise<{ id: string; sourceId: string }> };

/** Take an account out of the inbox and delete its synced copy. Bluesky and the company integration are untouched. */
export async function DELETE(request: NextRequest, { params }: Context) {
  const viewer = await requireCompanyViewer(request);
  if (viewer instanceof NextResponse) return viewer;
  const { id, sourceId } = await params;
  const result = await removeSource(viewer, id, sourceId);
  return result.ok ? NextResponse.json({ ok: true }) : NextResponse.json({ error: result.error }, { status: result.status });
}
