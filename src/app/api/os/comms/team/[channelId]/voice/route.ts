import { NextRequest, NextResponse } from 'next/server';
import { requireCompanyViewer } from '@/lib/companies/osRouteContext';
import { roomVoice } from '@/lib/comms/liveRoom';
import { noStoreJson } from '@/lib/api/noStoreJson';

export const dynamic = 'force-dynamic';
const headers = { 'Cache-Control': 'private, no-store' };

/** A short-lived token for the room's audio. 503 when voice (LiveKit) is not configured. */
export async function POST(request: NextRequest, { params }: { params: Promise<{ channelId: string }> }) {
  const viewer = await requireCompanyViewer(request); if (viewer instanceof NextResponse) return viewer;
  const result = await roomVoice(viewer, (await params).channelId);
  return result.ok ? noStoreJson({ url: result.url, token: result.token }) : noStoreJson({ error: result.error, configured: result.status !== 503 }, result.status);
}
