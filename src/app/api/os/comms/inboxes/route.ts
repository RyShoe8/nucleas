import { NextRequest, NextResponse } from 'next/server';
import { requireCompanyViewer } from '@/lib/companies/osRouteContext';
import { createInbox, listInboxes } from '@/lib/comms/inboxes';
import { noStoreJson } from '@/lib/api/noStoreJson';

export const dynamic = 'force-dynamic';

/** The viewer's inboxes, Team inboxes they can add, accounts they can bring in, and (for admins) every Team inbox. */
export async function GET(request: NextRequest) {
  const viewer = await requireCompanyViewer(request);
  if (viewer instanceof NextResponse) return viewer;
  return noStoreJson(await listInboxes(viewer));
}

/** Create a Personal inbox (anyone) or a Team inbox (administrators). */
export async function POST(request: NextRequest) {
  const viewer = await requireCompanyViewer(request);
  if (viewer instanceof NextResponse) return viewer;
  const body = (await request.json().catch(() => ({}))) as { kind?: unknown; name?: unknown; companyId?: unknown };
  const result = await createInbox(viewer, body);
  return result.ok ? NextResponse.json({ id: result.id }) : NextResponse.json({ error: result.error }, { status: result.status });
}
