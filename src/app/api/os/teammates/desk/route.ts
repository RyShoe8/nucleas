import { NextRequest, NextResponse } from 'next/server';
import { requireCompanyViewer } from '@/lib/companies/osRouteContext';
import { openDeskChat } from '@/lib/comms/deskChat';
import { getJob } from '@/lib/jobs/jobs';
import { teamRoleFor } from '@/lib/companies/teamRoles';
import { noStoreJson } from '@/lib/api/noStoreJson';

export const dynamic = 'force-dynamic';
const headers = { 'Cache-Control': 'private, no-store' };

/** Opens (or creates) this person's conversation with one teammate: { role }, or { jobId } for the teammate who owns that work. Messages use the team chat routes. */
export async function POST(request: NextRequest) {
  const viewer = await requireCompanyViewer(request); if (viewer instanceof NextResponse) return viewer;
  const body = (await request.json().catch(() => ({}))) as { role?: unknown; jobId?: unknown };
  let role = body.role;
  if (!role && typeof body.jobId === 'string') {
    const job = await getJob(viewer, body.jobId).catch(() => null);
    if (!job) return noStoreJson({ error: 'This work is not available.' }, 404);
    role = teamRoleFor(job);
  }
  const result = await openDeskChat(viewer, role);
  return result.ok ? noStoreJson({ id: result.id, name: result.name }) : noStoreJson({ error: result.error }, result.status);
}
