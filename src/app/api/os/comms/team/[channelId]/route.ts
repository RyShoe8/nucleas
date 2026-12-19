import { after, NextRequest, NextResponse } from 'next/server';
import { requireCompanyViewer } from '@/lib/companies/osRouteContext';
import { listTeamMessages, postTeamMessage } from '@/lib/comms/teamChat';

export const dynamic = 'force-dynamic';
export const maxDuration=300;
const headers = { 'Cache-Control': 'private, no-store' };

export async function GET(request: NextRequest, { params }: { params: Promise<{ channelId: string }> }) {
  const viewer = await requireCompanyViewer(request); if (viewer instanceof NextResponse) return viewer;
  const result = await listTeamMessages(viewer, (await params).channelId, request.nextUrl.searchParams.get('before') ?? undefined);
  return result.ok ? NextResponse.json({ messages: result.messages, more: result.more }, { headers }) : NextResponse.json({ error: result.error }, { status: result.status, headers });
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ channelId: string }> }) {
  const viewer = await requireCompanyViewer(request); if (viewer instanceof NextResponse) return viewer;
  const body = (await request.json().catch(() => ({}))) as { text?: unknown; voice?: unknown };
  const {channelId}=await params;
  const result = await postTeamMessage(viewer, channelId, body);
  if(result.ok&&result.route)after(async()=>{
    const {respond}=await import('@/lib/comms/meetingResponse');
    await respond(viewer,channelId,result.id);
  });
  return result.ok ? NextResponse.json({ id: result.id }, { headers }) : NextResponse.json({ error: result.error }, { status: result.status, headers });
}
