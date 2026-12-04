import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireCompanyViewer } from '@/lib/companies/osRouteContext';
import User from '@/lib/models/User';
import { AiHttpError } from '@/lib/ai/control/access';
import { aiError, aiResponse, readAiBody } from '@/lib/ai/control/http';
import { listReservations, reconcileReservation } from '@/lib/ai/control/reservationReview';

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
  try { const viewer = await admin(request); return aiResponse(await listReservations(String(viewer.organizationId))); }
  catch (error) { return aiError(error); }
}
const input = z.object({ runId: z.string().regex(/^[a-f\d]{24}$/i),
  verified: z.object({ actualMicros: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER), evidence: z.string().trim().min(10).max(1000) }).optional(),
}).strict();
export async function POST(request: NextRequest) {
  try {
    const viewer = await admin(request);
    const body = input.parse(await readAiBody(request));
    return aiResponse(await reconcileReservation(String(viewer.organizationId), String(viewer.userId), body.runId, body.verified));
  } catch (error) { return aiError(error); }
}
