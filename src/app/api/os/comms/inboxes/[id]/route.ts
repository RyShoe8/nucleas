import { NextRequest, NextResponse } from 'next/server';
import { requireCompanyViewer } from '@/lib/companies/osRouteContext';
import { changeInbox, deleteInbox } from '@/lib/comms/inboxes';

export const dynamic = 'force-dynamic';
type Context = { params: Promise<{ id: string }> };

/** join, leave, rename, set_role, remove_member. */
export async function PATCH(request: NextRequest, { params }: Context) {
  const viewer = await requireCompanyViewer(request);
  if (viewer instanceof NextResponse) return viewer;
  const body = (await request.json().catch(() => ({}))) as { action?: unknown; name?: unknown; userId?: unknown; role?: unknown };
  const id = (await params).id;
  const result =
    body.action === 'join' || body.action === 'leave' || body.action === 'share'
      ? await changeInbox(viewer, id, { action: body.action })
      : body.action === 'rename'
        ? await changeInbox(viewer, id, { action: 'rename', name: body.name })
        : body.action === 'set_role'
          ? await changeInbox(viewer, id, { action: 'set_role', userId: body.userId, role: body.role })
          : body.action === 'remove_member'
            ? await changeInbox(viewer, id, { action: 'remove_member', userId: body.userId })
            : ({ ok: false, status: 400, error: 'Unknown change.' } as const);
  return result.ok ? NextResponse.json({ ok: true }) : NextResponse.json({ error: result.error }, { status: result.status });
}

/** Delete the inbox and its synced copy. The accounts and company integrations stay connected. */
export async function DELETE(request: NextRequest, { params }: Context) {
  const viewer = await requireCompanyViewer(request);
  if (viewer instanceof NextResponse) return viewer;
  const result = await deleteInbox(viewer, (await params).id);
  return result.ok ? NextResponse.json({ ok: true }) : NextResponse.json({ error: result.error }, { status: result.status });
}
