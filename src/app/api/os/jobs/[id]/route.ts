import { retryDatabaseRead } from '@/lib/db/retryRead';
import { signalChange } from '@/lib/redis/changes';
import { randomUUID } from 'node:crypto';
import { after, NextRequest, NextResponse } from 'next/server';
import { requireCompanyViewer } from '@/lib/companies/osRouteContext';
import {
  editResponsibility,
  answerQuestions,
  approveJob,
  archiveJob,
  decideRun,
  executeJobRun,
  getJob,
  pauseJob,
  renameJob,
  setJobCompletion,
  setLinkBuildingSettings,
  setJobSchedule,
  publishingAction,
  rejectJob,
  resumeJob,
  retryDesign,
  runDesign,
  runNow,
  type ActionResult,
} from '@/lib/jobs/jobs';
import { removeLinkOpportunity, updateLinkOpportunity, verifyLinkOpportunity, viewerOwnsOpportunity } from '@/lib/jobs/linkOpportunities';
import { editWorkResult } from '@/lib/jobs/resultEdits';
import { allowLinkSubmissionRetry, executeLinkSubmission, requestLinkSubmission } from '@/lib/jobs/linkSubmissionService';
import { noStoreJson } from '@/lib/api/noStoreJson';

export const dynamic = 'force-dynamic';
// Runs and redesigns continue after the response.
// Research jobs may need several source/tool rounds. Fluid Compute supports this ceiling;
// progress is persisted throughout and the idle-run sweeper still recovers abandoned work.
export const maxDuration = 800;
type Context = { params: Promise<{ id: string }> };

export async function GET(request: NextRequest, { params }: Context) {
  const viewer = await retryDatabaseRead('jobs.viewer', () => requireCompanyViewer(request));
  if (viewer instanceof NextResponse) return viewer;
  const query=request.nextUrl.searchParams;
  const job = await getJob(viewer, (await params).id, query.get('runId') ?? undefined, {deliveryId:query.get('deliveryId')??undefined,opportunityId:query.get('opportunityId')??undefined});
  if (!job) return NextResponse.json({ error: 'Job not found.' }, { status: 404 });
  return noStoreJson({ job });
}

/**
 * { action: answer | approve | reject | run_now | accept_run | reject_run | pause | resume | archive, ... }
 *   answer: { answers: { [questionId]: { option?, text? } } }
 *   approve: { completion: 'review' | 'automatic' }
 *   rename: { title }
 *   completion: { completion: 'review' | 'automatic' } (later runs)
 *   accept_run / reject_run: { runId, note? }
 *   publishing_settings: { settings: { channels?, notifyUserIds?, examples? } }
 *   mark_posted: { deliveryId, postedUrl? } · skip_post / post_now: { deliveryId } · edit_post: { deliveryId, title?, body? }
 */
export async function POST(request: NextRequest, context: Context) {
  const reference = randomUUID();
  try {
    return await performAction(request, context);
  } catch (error) {
    const databaseUnavailable = error instanceof Error && /MongoNetwork|MongoServerSelection|MongoTopologyClosed|MongoNotConnected/.test(error.name);
    console.error('[os/jobs] action failed', { reference, path: request.nextUrl.pathname, error });
    return NextResponse.json({ error: `${databaseUnavailable ? 'The database connection was interrupted. Refresh to check the job status before retrying.' : 'The job action failed. Refresh to check its status before retrying.'} Reference: ${reference}`, reference }, { status: databaseUnavailable ? 503 : 500 });
  }
}

async function performAction(request: NextRequest, { params }: Context) {
  const viewer = await retryDatabaseRead('jobs.viewer', () => requireCompanyViewer(request));
  if (viewer instanceof NextResponse) return viewer;
  const id = (await params).id;
  const body = (await request.json().catch(() => ({}))) as {
    action?: unknown;
    answers?: unknown;
    completion?: unknown;
    runId?: unknown;
    revision?: unknown;
    changes?: unknown;
    note?: unknown;
    opportunityId?: unknown;
    checked?: unknown;
    expectedUpdatedAt?: unknown;
    status?: unknown;
    liveLinkUrl?: unknown;
    deliveryId?: unknown;
    postedUrl?: unknown;
    settings?: unknown;
    title?: unknown;
    instructions?: unknown; schedule?: unknown;
    body?: unknown;
  };
  const note = typeof body.note === 'string' ? body.note : undefined;
  let result: ActionResult & { runId?: string; dryRunId?: string };
  switch (body.action) {
    case 'retry_design':
      result = await retryDesign(viewer, id);
      if (result.ok) after(() => runDesign(viewer, id));
      break;
    case 'answer': {
      const answers = body.answers && typeof body.answers === 'object' ? (body.answers as Record<string, { option?: string; text?: string }>) : {};
      result = await answerQuestions(viewer, id, answers);
      if (result.ok) after(() => runDesign(viewer, id));
      break;
    }
    case 'approve':
      result = await approveJob(viewer, id, {
        completion: body.completion === 'automatic' ? 'automatic' : body.completion === 'review' ? 'review' : ('' as 'review'),
      });
      break;
    case 'reject':
      result = await rejectJob(viewer, id, note);
      break;
    case 'run_now':
      result = await runNow(viewer, id);
      break;
    case 'accept_run':
    case 'reject_run':
      result = await decideRun(viewer, id, typeof body.runId === 'string' ? body.runId : '', body.action === 'accept_run' ? 'accept' : 'reject', note, typeof body.revision === 'number' && Number.isSafeInteger(body.revision) && body.revision >= 0 ? body.revision : undefined);
      break;
    case 'edit_result':
      result = await editWorkResult(viewer, id, body);
      break;
    case 'edit_work':
      result = await editResponsibility(viewer, id, { title: body.title, instructions: body.instructions, schedule: body.schedule });
      break;
    case 'completion':
      result = await setJobCompletion(viewer, id, body.completion);
      break;
    case 'schedule':
      result = await setJobSchedule(viewer, id, body.schedule);
      break;
    case 'link_building_settings':
      result = await setLinkBuildingSettings(viewer, id, body.settings);
      break;
    case 'submit_opportunity': {
      const queued = await requestLinkSubmission(viewer, id, typeof body.opportunityId === 'string' ? body.opportunityId : '');
      if (!queued.ok) return NextResponse.json({ error: queued.error }, { status: queued.status });
      after(() => executeLinkSubmission(queued.opportunityId));
      const job = await getJob(viewer, id);
      if (!job) return NextResponse.json({ error: 'Job not found.' }, { status: 404 });
      result = { ok: true, job };
      break;
    }
    case 'allow_submission_retry': {
      const allowed = await allowLinkSubmissionRetry(viewer, id, typeof body.opportunityId === 'string' ? body.opportunityId : '', { checked: body.checked, expectedUpdatedAt: body.expectedUpdatedAt });
      if (!allowed.ok) return NextResponse.json({ error: allowed.error }, { status: allowed.status });
      const job = await getJob(viewer, id);
      if (!job) return NextResponse.json({ error: 'Job not found.' }, { status: 404 });
      result = { ok: true, job };
      break;
    }
    case 'rename':
      result = await renameJob(viewer, id, body.title);
      break;
    case 'pause':
      result = await pauseJob(viewer, id);
      break;
    case 'resume':
      result = await resumeJob(viewer, id);
      break;
    case 'archive':
      result = await archiveJob(viewer, id);
      break;
    case 'remove_opportunity':
    case 'opportunity_status': {
      const opportunityId = typeof body.opportunityId === 'string' ? body.opportunityId : '';
      const updated = body.action === 'remove_opportunity' ? await removeLinkOpportunity(viewer, id, opportunityId) : await updateLinkOpportunity(viewer, id, opportunityId, {
        status: body.status,
        note: body.note,
        liveLinkUrl: body.liveLinkUrl,
      });
      if (!updated.ok) return NextResponse.json({ error: updated.error }, { status: updated.status });
      const job = await getJob(viewer, id);
      if (!job) return NextResponse.json({ error: 'Job not found.' }, { status: 404 });
      result = { ok: true, job };
      break;
    }
    case 'verify_opportunity': {
      if (typeof body.opportunityId !== 'string' || !(await viewerOwnsOpportunity(viewer, id, body.opportunityId))) {
        return NextResponse.json({ error: 'Opportunity not found.' }, { status: 404 });
      }
      await verifyLinkOpportunity(body.opportunityId);
      const job = await getJob(viewer, id);
      if (!job) return NextResponse.json({ error: 'Job not found.' }, { status: 404 });
      result = { ok: true, job };
      break;
    }
    case 'publishing_settings':
    case 'mark_posted':
    case 'skip_post':
    case 'remove_post':
    case 'edit_post':
    case 'post_now':
    case 'rebuild_launch':
    case 'refill_post': {
      const publication = await publishingAction(viewer, id, body.action, body as Record<string, unknown>);
      if ('postedId' in publication) {
        after(async () => {
          try { await publication.finish(); }
          finally { await signalChange(String(viewer.organizationId)); }
        });
        return NextResponse.json({ postedId: publication.postedId });
      }
      // A rewrite outlasts the request; the card follows it on the saved draft.
      if (publication.finish) {
        const { finish } = publication;
        after(async () => {
          try { await finish(); }
          finally { await signalChange(String(viewer.organizationId)); }
        });
      }
      result = publication;
      break;
    }
    default:
      return NextResponse.json({ error: 'Unknown action.' }, { status: 400 });
  }
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
  const runId = result.runId ?? result.dryRunId;
  await signalChange(String(viewer.organizationId));
  if (runId) after(() => executeJobRun(runId));
  return NextResponse.json({ job: result.job, ...(runId ? { runId } : {}) });
}
