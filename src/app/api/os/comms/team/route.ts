import { after, NextRequest, NextResponse } from 'next/server';
import { requireCompanyViewer } from '@/lib/companies/osRouteContext';
import { postTeamMessage, createTeamChannel, listTeamChat, openDirectMessage } from '@/lib/comms/teamChat';
import { startRoom } from '@/lib/comms/liveRoom';

export const dynamic = 'force-dynamic';
export const maxDuration=300;
const headers = { 'Cache-Control': 'private, no-store' };

/** Team channels and direct messages this person can see, and who they can message. */
export async function GET(request: NextRequest) {
  const viewer = await requireCompanyViewer(request); if (viewer instanceof NextResponse) return viewer;
  return NextResponse.json(await listTeamChat(viewer), { headers });
}

/** Create a channel ({ name }), open a direct message ({ userId }) or start a live room ({ room: { topic, teammateRoles?, companyId? } }). */
export async function POST(request: NextRequest) {
  const viewer = await requireCompanyViewer(request); if (viewer instanceof NextResponse) return viewer;
  const body = (await request.json().catch(() => ({}))) as { name?: unknown; topic?: unknown; userId?: unknown; room?: { agenda?:unknown;topic?: unknown; teammateRole?: unknown; teammateRoles?: unknown; companyId?: unknown } };
  const result = body.room && typeof body.room === 'object' ? await startRoom(viewer, body.room) : body.userId !== undefined ? await openDirectMessage(viewer, body) : await createTeamChannel(viewer, body);
  if(result.ok&&typeof body.room?.agenda==='string'&&body.room.agenda.trim()){
    const first=await postTeamMessage(viewer,result.id,{text:'Draft a plan for this agenda. '+body.room.agenda.trim().slice(0,2000)});
    if(first.ok&&first.route)after(async()=>{
        const {respond}=await import('@/lib/comms/meetingResponse');
        await respond(viewer,result.id,first.id);
    });
  }
  return result.ok ? NextResponse.json({ id: result.id }, { headers }) : NextResponse.json({ error: result.error }, { status: result.status, headers });
}
