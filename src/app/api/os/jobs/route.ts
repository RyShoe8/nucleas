import { after, NextRequest, NextResponse } from 'next/server';
import { requireCompanyViewer } from '@/lib/companies/osRouteContext';
import { isCostLevel } from '@/lib/ai/engine/select';
import { createCasinoDiscovery } from '@/lib/casinoDiscovery/create';
import { getJob, type JobView } from '@/lib/jobs/jobs';
import type { CompanyViewer } from '@/lib/companies/companyProfile';
import { approveJob, createJob, createPublishing, createTemplateJob, executeJobRun, listJobs, runDesign } from '@/lib/jobs/jobs';
import { claimWorkDraft, finishWorkDraft, releaseWorkDraft } from '@/lib/work/submissions';
import { completionChoice, confirmedUnderstanding } from '@/lib/work/given';
import { noStoreJson } from '@/lib/api/noStoreJson';

export const dynamic = 'force-dynamic';
// Designing continues after the response (Nucleas investigates, then designs or asks).
export const maxDuration = 300;

/** Jobs across every company the viewer can see. ?all=1 includes rejected and archived; ?companyId= narrows. */
export async function GET(request: NextRequest) {
  const viewer = await requireCompanyViewer(request);
  if (viewer instanceof NextResponse) return viewer;
  const jobs = await listJobs(viewer, {
    includeClosed: request.nextUrl.searchParams.get('all') === '1',
    companyId: request.nextUrl.searchParams.get('companyId') ?? undefined,
  });
  return noStoreJson({ jobs });
}

/** A new job from a request: { companyId, request, level?, approve? }. Returns at once; Nucleas designs it in the background. */
export async function POST(request: NextRequest) {
  const viewer = await requireCompanyViewer(request);
  if (viewer instanceof NextResponse) return viewer;
  const body = (await request.json().catch(() => ({}))) as NewJob;
  if (typeof body.draftTurnId !== 'string' || typeof body.companyId !== 'string') return create(viewer, body);
  // Work drafted in Ask becomes one job, however many times the draft is reopened or sent.
  try {
    const claim = await claimWorkDraft(viewer, body.draftTurnId, body.companyId);
    if (claim.created) {
      return claim.created.kind === 'job'
        ? NextResponse.json({ job: await getJob(viewer, claim.created.id) })
        : NextResponse.json({ error: 'This work was already prepared. Reopen it from Ask to see it.' }, { status: 409 });
    }
    try {
      const response = await create(viewer, body);
      const { job } = response.ok ? ((await response.clone().json()) as { job?: { id: string } | null }) : { job: null };
      if (job) await finishWorkDraft(viewer, body.draftTurnId, claim.token, { kind: 'job', id: job.id });
      else await releaseWorkDraft(viewer, body.draftTurnId, claim.token);
      return response;
    } catch (error) {
      await releaseWorkDraft(viewer, body.draftTurnId, claim.token);
      throw error;
    }
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Could not prepare work.' }, { status: 400 });
  }
}

interface NewJob { companyId?: unknown; request?: unknown; level?: unknown; template?: unknown; config?: unknown; understanding?: unknown; approve?: unknown; draftTurnId?: unknown }

async function create(viewer: CompanyViewer, body: NewJob): Promise<NextResponse> {
  if (typeof body.companyId !== 'string') {
    return NextResponse.json({ error: 'companyId is required.' }, { status: 400 });
  }
  if (body.template === 'casino_discovery') {
    try { const id = await createCasinoDiscovery(viewer, body.companyId); return NextResponse.json(await approveTemplate(viewer, await getJob(viewer, id), body.approve)); }
    catch(error) { return NextResponse.json({ error: error instanceof Error ? error.message : 'Could not configure discovery.' }, { status: 400 }); }
  }
  if (body.template === 'social_publish') {
    // The confirmed plan from /api/os/jobs/plan; the dry run starts straight away.
    const result = await createPublishing(viewer, { ...(body.config && typeof body.config === 'object' ? body.config : {}), companyId: body.companyId });
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
    if (result.dryRunId) after(() => executeJobRun(result.dryRunId!));
    return NextResponse.json({ job: result.job });
  }
  if (body.template === 'signature_outreach' || body.template === 'link_building' || body.template === 'seo_brief' || body.template === 'marketing_plan' || body.template === 'brand_voice') {
    const result = await createTemplateJob(viewer, {
      companyId: body.companyId,
      template: body.template,
      config: body.config,
      level: isCostLevel(body.level) ? body.level : undefined,
    });
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
    return NextResponse.json(await approveTemplate(viewer, result.job, body.approve));
  }
  if (typeof body.request !== 'string') {
    return NextResponse.json({ error: 'request is required.' }, { status: 400 });
  }
  const result = await createJob(viewer, { companyId: body.companyId, request: body.request, level: isCostLevel(body.level) ? body.level : undefined, background: true, understanding: confirmedUnderstanding(body.understanding) });
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
  after(() => runDesign(viewer, result.job.id));
  return NextResponse.json({ job: result.job });
}

/** These jobs' plans are known before they are created, so the approval given with the request starts the sample at once. */
async function approveTemplate(viewer: CompanyViewer, job: JobView | null, approve: unknown): Promise<{ job: JobView | null }> {
  const completion = completionChoice(approve);
  if (!completion || job?.status !== 'proposed') return { job };
  const approved = await approveJob(viewer, job.id, { completion });
  // The job exists either way; one that could not start waits in Work with its Approve button.
  if (!approved.ok) return { job };
  if (approved.dryRunId) after(() => executeJobRun(approved.dryRunId!));
  return { job: approved.job };
}
