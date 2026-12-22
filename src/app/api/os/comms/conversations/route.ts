import { NextRequest, NextResponse } from 'next/server';
import { requireCompanyViewer } from '@/lib/companies/osRouteContext';
import { listQueue, type QueueFilter } from '@/lib/comms/conversations';
import { noStoreJson } from '@/lib/api/noStoreJson';

export const dynamic = 'force-dynamic';

/** The unified queue across the viewer's inboxes. */
export async function GET(request: NextRequest) {
  const viewer = await requireCompanyViewer(request);
  if (viewer instanceof NextResponse) return viewer;
  const p = request.nextUrl.searchParams;
  const filter: QueueFilter = {
    inboxId: p.get('inboxId') ?? undefined,
    status: p.get('status') === 'done' ? 'done' : p.get('status') === 'all' ? 'all' : 'open',
    needs: p.get('needs') === '1',
    sourceIds: p.get('sourceIds')?.split(',').filter(Boolean).slice(0, 50),
    q: p.get('q') ?? undefined,
    assigned: p.get('assigned') === 'me' ? 'me' : p.get('assigned') === 'unassigned' ? 'unassigned' : undefined,
    companyId: p.get('companyId') ?? undefined,
    kind: p.get('kind') === 'dm' ? 'dm' : p.get('kind') === 'public' ? 'public' : undefined,
    before: p.get('before') ?? undefined,
    limit: Number(p.get('limit')) || 50,
  };
  return noStoreJson({ items: await listQueue(viewer, filter) });
}
