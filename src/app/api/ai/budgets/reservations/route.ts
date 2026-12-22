import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireCompanyViewer } from '@/lib/companies/osRouteContext';
import User from '@/lib/models/User';
import { AiHttpError } from '@/lib/ai/control/access';
import { aiError, readAiBody } from '@/lib/ai/control/http';
import { listReservations, previewStaleHolds, reconcileReservation, releaseStaleHolds, STALE_HOLD_DEFAULT_HOURS, STALE_HOLD_MAX_HOURS } from '@/lib/ai/control/reservationReview';
import { objectIdSchema } from '@nucleas/ai-contracts';
import { noStoreJson } from '@/lib/api/noStoreJson';

export const dynamic = 'force-dynamic';
async function admin(request: NextRequest) {
  const viewer = await requireCompanyViewer(request);
  if (viewer instanceof NextResponse) throw new AiHttpError(401, 'Sign in to continue.');
  const user = await User.findById(viewer.userId).select('isAdmin').lean();
  if (viewer.role !== 'Administrator' && !user?.isAdmin) throw new AiHttpError(403, 'Only administrators can reconcile reservations.');
  if (request.method !== 'GET' && request.headers.get('origin') !== new URL(request.url).origin) throw new AiHttpError(403, 'Invalid request origin.');
  return viewer;
}
export async function GET(request: NextRequest) {
  try {
    const viewer = await admin(request);
    const stale = request.nextUrl.searchParams.get('staleHours');
    if (stale !== null) return noStoreJson(await previewStaleHolds(String(viewer.organizationId), hours.parse(stale)));
    return noStoreJson(await listReservations(String(viewer.organizationId)));
  }
  catch (error) { return aiError(error); }
}
const hours = z.coerce.number().int().min(1).max(STALE_HOLD_MAX_HOURS).default(STALE_HOLD_DEFAULT_HOURS);
const reconcile = z.object({ runId: objectIdSchema,
  verified: z.object({ actualMicros: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER), evidence: z.string().trim().min(10).max(1000) }).optional(),
}).strict();
const releaseStale = z.object({ action: z.literal('release_stale'), olderThanHours: hours, runIds: z.array(objectIdSchema).min(1).max(500) }).strict();
const input = z.union([releaseStale, reconcile]);
export async function POST(request: NextRequest) {
  try {
    const viewer = await admin(request);
    const body = input.parse(await readAiBody(request));
    if ('action' in body) return noStoreJson(await releaseStaleHolds(String(viewer.organizationId), String(viewer.userId), body.olderThanHours, body.runIds));
    return noStoreJson(await reconcileReservation(String(viewer.organizationId), String(viewer.userId), body.runId, body.verified));
  } catch (error) { return aiError(error); }
}
