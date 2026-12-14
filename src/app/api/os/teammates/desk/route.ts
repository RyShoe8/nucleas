import { NextRequest, NextResponse } from 'next/server';
import { requireCompanyViewer } from '@/lib/companies/osRouteContext';
import { openDeskChat } from '@/lib/comms/deskChat';

export const dynamic = 'force-dynamic';
const headers = { 'Cache-Control': 'private, no-store' };

/** Opens (or creates) this person's conversation with one teammate: { role }. Messages use the team chat routes. */
export async function POST(request: NextRequest) {
  const viewer = await requireCompanyViewer(request); if (viewer instanceof NextResponse) return viewer;
  const body = (await request.json().catch(() => ({}))) as { role?: unknown };
  const result = await openDeskChat(viewer, body.role);
  return result.ok ? NextResponse.json({ id: result.id, name: result.name }, { headers }) : NextResponse.json({ error: result.error }, { status: result.status, headers });
}
