import { after, NextRequest, NextResponse } from 'next/server';
import { requireCompanyViewer } from '@/lib/companies/osRouteContext';
import { setAccountInComms } from '@/lib/comms/inboxes';
import { syncSource } from '@/lib/comms/bluesky/sync';

export const dynamic = 'force-dynamic';

/** Add a company's social account to your Comms ({ connectionId, add: true }) or take it out (add: false). */
export async function POST(request: NextRequest) {
  const viewer = await requireCompanyViewer(request);
  if (viewer instanceof NextResponse) return viewer;
  const body = (await request.json().catch(() => ({}))) as { connectionId?: unknown; add?: unknown };
  const result = await setAccountInComms(viewer, typeof body.connectionId === 'string' ? body.connectionId : '', body.add !== false);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
  if (result.sourceId) {
    const sourceId = result.sourceId;
    after(() => syncSource(sourceId).then(() => undefined));
  }
  return NextResponse.json({ ok: true });
}
