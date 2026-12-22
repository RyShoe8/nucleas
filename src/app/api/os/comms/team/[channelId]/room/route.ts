import { NextRequest, NextResponse } from 'next/server';
import { requireCompanyViewer } from '@/lib/companies/osRouteContext';
import {visible} from '@/lib/comms/teamChat';
import {meetingState,roomChange} from '@/lib/comms/meeting';
import { askRoomTeammate, deleteRoom, endRoom } from '@/lib/comms/liveRoom';
import { noStoreJson } from '@/lib/api/noStoreJson';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

export async function GET(request:NextRequest,{params}:{params:Promise<{channelId:string}>}){
  const viewer=await requireCompanyViewer(request);if(viewer instanceof NextResponse)return viewer;
  const c=await visible(viewer,(await params).channelId);
  if(!c||c.kind!=='room'||c.dmKey)return noStoreJson({error:'Meeting unavailable.'}, 404);
  return noStoreJson(await meetingState(viewer,c));
}

/** { action: 'ask', role?, focus? } has one of the room's teammates reply (the first unless role names another) (focus = the work problem a desk chat is about); { action: 'end' } ends the room and saves its outcome. */
export async function POST(request: NextRequest, { params }: { params: Promise<{ channelId: string }> }) {
  const viewer = await requireCompanyViewer(request); if (viewer instanceof NextResponse) return viewer;
  const body = (await request.json().catch(() => ({}))) as { action?: unknown; focus?: unknown; role?: unknown };
  const id = (await params).channelId;
  if(body.action==='invite'||body.action==='plan'){
    try{await roomChange(viewer,id,body);return noStoreJson({ok:true})}
    catch(error){return noStoreJson({error:error instanceof Error?error.message:'Change not saved.'}, 409)}
  }
  if (body.action === 'ask') {
    const result = await askRoomTeammate(viewer, id, body.focus, body.role);
    return result.ok ? noStoreJson({ id: result.id }) : noStoreJson({ error: result.error }, result.status);
  }
  if (body.action === 'end') {
    const result = await endRoom(viewer, id);
    return result.ok ? noStoreJson({ outcome: result.outcome }) : noStoreJson({ error: result.error }, result.status);
  }
  return noStoreJson({ error: 'Unknown room action.' }, 400);
}

/** Deletes the meeting and its conversation for everyone. */
export async function DELETE(request: NextRequest, { params }: { params: Promise<{ channelId: string }> }) {
  const viewer = await requireCompanyViewer(request); if (viewer instanceof NextResponse) return viewer;
  const result = await deleteRoom(viewer, (await params).channelId);
  return result.ok ? noStoreJson({ ok: true }) : noStoreJson({ error: result.error }, result.status);
}
