import { NextRequest, NextResponse } from 'next/server';
import { requireCompanyViewer } from '@/lib/companies/osRouteContext';
import { roomVoice } from '@/lib/comms/liveRoom';

export const dynamic = 'force-dynamic';
const headers = { 'Cache-Control': 'private, no-store' };

/** A short-lived token for the room's audio. 503 when voice (LiveKit) is not configured. */
export async function POST(request: NextRequest, { params }: { params: Promise<{ channelId: string }> }) {
  const viewer = await requireCompanyViewer(request); if (viewer instanceof NextResponse) return viewer;
  const result = await roomVoice(viewer, (await params).channelId);
  return result.ok ? NextResponse.json({ url: result.url, token: result.token }, { headers }) : NextResponse.json({ error: result.error, configured: result.status !== 503 }, { status: result.status, headers });
}
