import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireCompanyViewer } from '@/lib/companies/osRouteContext';
import { getCompanyProfile } from '@/lib/companies/companyProfile';
import { freshEyesReview } from '@/lib/ai/freshEyes';
import { noStoreJson } from '@/lib/api/noStoreJson';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

const body = z.object({
  topic: z.string().trim().min(1).max(6000),
  plan: z.string().trim().min(1).max(40_000),
});

/**
 * Fresh-eyes review of a meeting plan before it is finalized: a model that never saw the meeting reads only
 * the topic and the plan and lists what the people carrying it out would have to guess. Nothing is saved.
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const viewer = await requireCompanyViewer(request);
  if (viewer instanceof NextResponse) return viewer;
  const { id } = await params;
  if (!(await getCompanyProfile(viewer, id))) return NextResponse.json({ error: 'Company not found.' }, { status: 404 });
  const parsed = body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 });
  const review = await freshEyesReview({
    organizationId: String(viewer.organizationId),
    userId: viewer.userId,
    kind: 'plan',
    document: `# Topic\n${parsed.data.topic}\n\n# Plan\n${parsed.data.plan}`,
    signal: request.signal,
  }).catch((error) => { console.error('[meetings] fresh-eyes review failed', error); return null; });
  if (!review) return NextResponse.json({ error: 'The fresh-eyes review is unavailable right now.' }, { status: 503 });
  return noStoreJson({ issues: review.issues, model: review.model, costMicros: review.costMicros });
}
