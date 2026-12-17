import { NextRequest, NextResponse } from 'next/server';
import { requireCompanyViewer } from '@/lib/companies/osRouteContext';
import { explainRunFailure } from '@/lib/jobs/explainFailure';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;
const headers = { 'Cache-Control': 'private, no-store' };

/** { runId } returns the stopped run's reason in plain English, writing it once if it is not saved yet. */
export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const viewer = await requireCompanyViewer(request); if (viewer instanceof NextResponse) return viewer;
  const body = (await request.json().catch(() => ({}))) as { runId?: unknown };
  const { id } = await context.params;
  const result = await explainRunFailure(viewer, id, typeof body.runId === 'string' ? body.runId : '');
  return result.ok ? NextResponse.json({ text: result.text }, { headers }) : NextResponse.json({ error: result.error }, { status: result.status, headers });
}
