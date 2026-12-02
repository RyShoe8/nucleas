import { after, NextRequest, NextResponse } from 'next/server';
import { requireCompanyViewer } from '@/lib/companies/osRouteContext';
import { addSource, connectBlueskySource } from '@/lib/comms/inboxes';
import { syncSource } from '@/lib/comms/bluesky/sync';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;
type Context = { params: Promise<{ id: string }> };

/** Bring a company's connected Bluesky account into this inbox, then take in its recent items. */
export async function POST(request: NextRequest, { params }: Context) {
  const viewer = await requireCompanyViewer(request);
  if (viewer instanceof NextResponse) return viewer;
  const body = (await request.json().catch(() => ({}))) as { connectionId?: unknown; handle?: unknown; appPassword?: unknown };
  const id = (await params).id;
  const result = body.handle !== undefined || body.appPassword !== undefined
    ? await connectBlueskySource(viewer, id, body)
    : await addSource(viewer, id, typeof body.connectionId === 'string' ? body.connectionId : '');
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
  after(() => syncSource(result.id).then(() => undefined));
  return NextResponse.json({ id: result.id });
}
