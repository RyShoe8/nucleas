import { NextRequest, NextResponse } from 'next/server';
import { requireCompanyViewer } from '@/lib/companies/osRouteContext';
import { explainItemFailure, explainRunFailure } from '@/lib/jobs/explainFailure';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;
const headers = { 'Cache-Control': 'private, no-store' };

/** { runId }, { opportunityId } or { deliveryId } returns that stopped run's, listing's or post's reason in plain English, writing it once if it is not saved yet. */
export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const viewer = await requireCompanyViewer(request); if (viewer instanceof NextResponse) return viewer;
  const body = (await request.json().catch(() => ({}))) as { runId?: unknown; opportunityId?: unknown; deliveryId?: unknown };
  const { id } = await context.params;
  const text = (v: unknown) => typeof v === 'string' && v ? v : undefined;
  const result = text(body.opportunityId) || text(body.deliveryId)
    ? await explainItemFailure(viewer, id, { opportunityId: text(body.opportunityId), deliveryId: text(body.deliveryId) })
    : await explainRunFailure(viewer, id, text(body.runId) ?? '');
  return result.ok ? NextResponse.json({ text: result.text }, { headers }) : NextResponse.json({ error: result.error }, { status: result.status, headers });
}
