import { NextRequest, NextResponse } from 'next/server';
import { requireCompanyViewer } from '@/lib/companies/osRouteContext';
import Employee from '@/lib/models/Employee';
import { cleanLook } from '@/lib/office/look';
import { signalChange } from '@/lib/redis/changes';
import { noStoreJson } from '@/lib/api/noStoreJson';

export const dynamic = 'force-dynamic';
const headers = { 'Cache-Control': 'private, no-store' };

/** Save a person's office character. People edit their own; administrators can edit or reset anyone's. */
export async function PUT(request: NextRequest) {
  const viewer = await requireCompanyViewer(request); if (viewer instanceof NextResponse) return viewer;
  const body = (await request.json().catch(() => ({}))) as { userId?: unknown; look?: unknown };
  const userId = typeof body.userId === 'string' ? body.userId : viewer.userId;
  if (userId !== viewer.userId && viewer.role !== 'Administrator') return noStoreJson({ error: 'You can change only your own look.' }, 403);
  const look = body.look === null ? null : cleanLook(body.look);
  if (body.look !== null && !look) return noStoreJson({ error: 'That look could not be saved.' }, 400);
  const result = await Employee.updateOne({ organizationId: String(viewer.organizationId), userId }, look ? { $set: { officeLook: look } } : { $unset: { officeLook: 1 } });
  if (!result.matchedCount) return noStoreJson({ error: 'That person is not in your organization.' }, 404);
  await signalChange(String(viewer.organizationId));
  return noStoreJson({ ok: true });
}
