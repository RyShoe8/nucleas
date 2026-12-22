import { NextRequest, NextResponse } from 'next/server';
import { requireCompanyViewer } from '@/lib/companies/osRouteContext';
import {visible} from '@/lib/comms/teamChat';
import {meetingState,roomChange} from '@/lib/comms/meeting';
import { askRoomTeammate, deleteRoom, endRoom } from '@/lib/comms/liveRoom';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;
const headers = { 'Cache-Control': 'private, no-store' };

export async function GET(request:NextRequest,{params}:{params:Promise<{channelId:string}>}){
  const viewer=await requireCompanyViewer(request);if(viewer instanceof NextResponse)return viewer;
  const c=await visible(viewer,(await params).channelId);
  if(!c||c.kind!=='room'||c.dmKey)return NextResponse.json({error:'Meeting unavailable.'},{status:404,headers});
  return NextResponse.json(await meetingState(viewer,c),{headers});
}

/** { action: 'ask', role?, focus? } has one of the room's teammates reply (the first unless role names another) (focus = the work problem a desk chat is about); { action: 'end' } ends the room and saves its outcome. */
export async function POST(request: NextRequest, { params }: { params: Promise<{ channelId: string }> }) {
  const viewer = await requireCompanyViewer(request); if (viewer instanceof NextResponse) return viewer;
  const body = (await request.json().catch(() => ({}))) as { action?: unknown; focus?: unknown; role?: unknown };
  const id = (await params).channelId;
  if(body.action==='invite'||body.action==='plan'){
    try{await roomChange(viewer,id,body);return NextResponse.json({ok:true},{headers})}
    catch(error){return NextResponse.json({error:error instanceof Error?error.message:'Change not saved.'},{headers,status:409})}
  }
  if (body.action === 'ask') {
    const result = await askRoomTeammate(viewer, id, body.focus, body.role);
    return result.ok ? NextResponse.json({ id: result.id }, { headers }) : NextResponse.json({ error: result.error }, { status: result.status, headers });
  }
  if (body.action === 'end') {
    const result = await endRoom(viewer, id);
    return result.ok ? NextResponse.json({ outcome: result.outcome }, { headers }) : NextResponse.json({ error: result.error }, { status: result.status, headers });
  }
  return NextResponse.json({ error: 'Unknown room action.' }, { status: 400, headers });
}

/** Deletes the meeting and its conversation for everyone. */
export async function DELETE(request: NextRequest, { params }: { params: Promise<{ channelId: string }> }) {
  const viewer = await requireCompanyViewer(request); if (viewer instanceof NextResponse) return viewer;
  const result = await deleteRoom(viewer, (await params).channelId);
  return result.ok ? NextResponse.json({ ok: true }, { headers }) : NextResponse.json({ error: result.error }, { status: result.status, headers });
}
