import { NextRequest, NextResponse } from 'next/server';
import { requireCompanyViewer } from '@/lib/companies/osRouteContext';
import { createTeamChannel, listTeamChat, openDirectMessage } from '@/lib/comms/teamChat';

export const dynamic = 'force-dynamic';
const headers = { 'Cache-Control': 'private, no-store' };

/** Team channels and direct messages this person can see, and who they can message. */
export async function GET(request: NextRequest) {
  const viewer = await requireCompanyViewer(request); if (viewer instanceof NextResponse) return viewer;
  return NextResponse.json(await listTeamChat(viewer), { headers });
}

/** Create a channel ({ name }) or open a direct message ({ userId }). */
export async function POST(request: NextRequest) {
  const viewer = await requireCompanyViewer(request); if (viewer instanceof NextResponse) return viewer;
  const body = (await request.json().catch(() => ({}))) as { name?: unknown; topic?: unknown; userId?: unknown };
  const result = body.userId !== undefined ? await openDirectMessage(viewer, body) : await createTeamChannel(viewer, body);
  return result.ok ? NextResponse.json({ id: result.id }, { headers }) : NextResponse.json({ error: result.error }, { status: result.status, headers });
}
