import { after, NextRequest, NextResponse } from 'next/server';
import { requireCompanyViewer } from '@/lib/companies/osRouteContext';
import { attentionFor } from '@/lib/attention/service';
import { attentionResponseError, type AttentionResponse } from '@/lib/attention/types';
import { answerQuestions, executeJobRun, runDesign, runNow } from '@/lib/jobs/jobs';
import { decideApproval } from '@/lib/capabilities/runtime';
import { signalChange } from '@/lib/redis/changes';
import { noStoreJson } from '@/lib/api/noStoreJson';
const headers = { 'Cache-Control': 'private, no-store' };

/** Answers one Needs You request in place: the same actions its screen offers, checked against the request as it
 *  stands now for this person. Used by the Needs You list, the desktop bar and phone notifications. */
export async function POST(request: NextRequest) {
  const viewer = await requireCompanyViewer(request); if (viewer instanceof NextResponse) return viewer;
  const body = await request.json().catch(() => null) as { itemId?: unknown; response?: unknown } | null;
  if (typeof body?.itemId !== 'string' || body.itemId.length > 300) return noStoreJson({ error: 'Choose a request to answer.' }, 400);
  const item = (await attentionFor(viewer)).find(i => i.id === body.itemId);
  if (!item) return noStoreJson({ error: 'This request is no longer waiting for you.' }, 404);
  const invalid = attentionResponseError(item.answer, body.response);
  if (invalid) return noStoreJson({ error: invalid }, 400);
  const response = body.response as AttentionResponse, jobId = item.payload.jobId;
  let result: { ok: boolean; status?: number; error?: string; runId?: string };
  if (response.kind === 'questions') {
    result = await answerQuestions(viewer, jobId, response.answers);
    if (result.ok) after(() => runDesign(viewer, jobId));
  } else if (response.kind === 'decide') {
    result = await decideApproval(viewer, item.payload.approvalId, response.decision);
  } else {
    result = await runNow(viewer, jobId);
    if (result.ok && result.runId) { const runId = result.runId; after(() => executeJobRun(runId)); }
  }
  if (!result.ok) return noStoreJson({ error: result.error || 'Could not answer this request.' }, result.status || 400);
  await signalChange(String(viewer.organizationId));
  return noStoreJson({ ok: true });
}
