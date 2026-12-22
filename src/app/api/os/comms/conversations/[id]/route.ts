import { NextRequest, NextResponse } from 'next/server';
import { requireCompanyViewer } from '@/lib/companies/osRouteContext';
import { actOnConversation, getConversation, type ConversationAction } from '@/lib/comms/conversations';
import { noStoreJson } from '@/lib/api/noStoreJson';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;
type Context = { params: Promise<{ id: string }> };

/** The conversation, its full post and context. `?refresh=1` first checks the thread on Bluesky for anything missed. */
export async function GET(request: NextRequest, { params }: Context) {
  const viewer = await requireCompanyViewer(request);
  if (viewer instanceof NextResponse) return viewer;
  const result = await getConversation(viewer, (await params).id, { refresh: request.nextUrl.searchParams.get('refresh') === '1' });
  return result.ok ? noStoreJson(result.detail) : NextResponse.json({ error: result.error }, { status: result.status });
}

/** claim (force to take over), release, assign, done, reopen. */
export async function POST(request: NextRequest, { params }: Context) {
  const viewer = await requireCompanyViewer(request);
  if (viewer instanceof NextResponse) return viewer;
  const body = (await request.json().catch(() => ({}))) as { action?: unknown; force?: unknown; userId?: unknown };
  let action: ConversationAction | null = null;
  if (body.action === 'claim') action = { action: 'claim', force: body.force === true };
  else if (body.action === 'release' || body.action === 'done' || body.action === 'reopen') action = { action: body.action };
  else if (body.action === 'assign' && (body.userId === null || typeof body.userId === 'string')) action = { action: 'assign', userId: body.userId as string | null };
  if (!action) return NextResponse.json({ error: 'Unknown action.' }, { status: 400 });
  const result = await actOnConversation(viewer, (await params).id, action);
  return result.ok ? NextResponse.json({ ok: true, replying: result.replying }) : NextResponse.json({ error: result.error }, { status: result.status });
}
