import { NextRequest, NextResponse } from 'next/server';
import { requireCompanyViewer } from '@/lib/companies/osRouteContext';
import { replyToConversation } from '@/lib/comms/conversations';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;
type Context = { params: Promise<{ id: string }> };

/**
 * Send a reply through the guard. Body: text, version (the one the writer saw), idempotencyKey, force (send anyway
 * after a conflict was shown). A 409 carries `conflict` so the window can show what changed.
 */
export async function POST(request: NextRequest, { params }: Context) {
  const viewer = await requireCompanyViewer(request);
  if (viewer instanceof NextResponse) return viewer;
  const body = (await request.json().catch(() => ({}))) as { text?: unknown; version?: unknown; idempotencyKey?: unknown; force?: unknown };
  const result = await replyToConversation(viewer, (await params).id, body);
  return result.ok ? NextResponse.json({ ok: true, duplicate: Boolean(result.duplicate) }) : NextResponse.json({ error: result.error, conflict: result.conflict }, { status: result.status });
}
