import { NextRequest, NextResponse } from 'next/server';
import { requireCompanyViewer } from '@/lib/companies/osRouteContext';
import { orgTeammates, updateTeammate } from '@/lib/companies/teammates';
import { TEAM_ROLES } from '@/lib/companies/teamRoles';
import { signalChange } from '@/lib/redis/changes';
import { noStoreJson } from '@/lib/api/noStoreJson';

export const dynamic = 'force-dynamic';
const headers = { 'Cache-Control': 'private, no-store' };

/** The organization's AI teammates, one per role. */
export async function GET(request: NextRequest) {
  const viewer = await requireCompanyViewer(request); if (viewer instanceof NextResponse) return viewer;
  const all = await orgTeammates(viewer.organizationId);
  return noStoreJson({ teammates: TEAM_ROLES.filter(r => all[r].active).map(r => all[r]), canEdit: viewer.role === 'Administrator' });
}

/** Administrators rename a teammate, change their look, or hide their breaks. */
export async function PUT(request: NextRequest) {
  const viewer = await requireCompanyViewer(request); if (viewer instanceof NextResponse) return viewer;
  if (viewer.role !== 'Administrator') return noStoreJson({ error: 'Only administrators can change teammates.' }, 403);
  const body = (await request.json().catch(() => ({}))) as { role?: unknown; name?: unknown; showBreaks?: unknown; look?: unknown };
  const result = await updateTeammate(viewer.organizationId, viewer.userId, body.role, body);
  if (!result.ok) return noStoreJson({ error: result.error }, result.status);
  await signalChange(String(viewer.organizationId));
  return noStoreJson({ ok: true });
}
