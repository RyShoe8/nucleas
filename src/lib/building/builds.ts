import { withItemCap } from '@/lib/ai/control/itemCap';
import { companyTeamContext } from '@/lib/companies/teamContext';
import { consultTeammates, renderAdvice, type MemberAdvice } from '@/lib/companies/teamConsult';
import 'server-only';
import { after } from 'next/server';
import { Types } from 'mongoose';
import { BuildRequest, type BuildStatus } from '@/lib/models/BuildRequest';
import { AiIdeExecutionArtifact } from '@/lib/models/AiIdeExecutionArtifact';
import { AiProjectRepository } from '@/lib/models/AiProjectRepository';
import { getCompanyProfile, isCompanyManager, listCompanyProfiles, loadCompanyViewer, type CompanyViewer } from '@/lib/companies/companyProfile';
import { attemptOrchestratedIdeReply, BUILD_METHOD } from '@/lib/ai/teamChat';
import { getRepoSnapshot } from '@/lib/ai/repo/snapshot';
import { projectGuide } from '@/lib/ai/repo/projectGuide';
import { executeInRemoteSandbox } from '@/lib/ai/executionWorkerClient';
import { createInstallationOctokit } from '@/lib/ai/githubAppClient';
import { readEngineSettings, selectModel, type CostLevel, type ModelChoice } from '@/lib/ai/engine/select';
import { listAvailableModels, priceTokens } from '@/lib/ai/engine/catalog';
import { gatewayFromModelProfile } from '@/lib/ai/rolePipeline/profiles';
import { AiRun } from '@/lib/models/AiControl';
import { resolveCompanyRepository } from './companyCode';
import { applyFilePatch, parsePatch, PatchError } from './applyPatch';
import { advanceAutoMerges, autoConfirmFor } from './autoConfirm';

/**
 * Building: code changes from plan to pull request, across every company.
 * Ask proposes a plan; a manager approves (optionally after editing), rejects or discards it;
 * approved plans queue and build in the isolated build service; a manager opens the pull request.
 */

const OPEN_STATUSES: BuildStatus[] = ['planning', 'proposed', 'queued', 'building', 'ready', 'failed'];
/** Longest a build may run before the sweep marks it failed (the build service stops at 4 minutes). */
const BUILD_TIMEOUT_MS = 12 * 60 * 1000;
/** Planning runs after the reply, inside the same 800 s function; anything still planning after this was cut off. */
const PLANNING_TIMEOUT_MS = 16 * 60 * 1000;
/** Time the background planner may spend, leaving room for the reply that started it and for saving. */
const BACKGROUND_PLAN_BUDGET_MS = 600_000;

export interface BuildView {
  workAgreement?: import('@/lib/work/agreements').WorkAgreement;
  assignedMemberId?: string;
  teamRole?: 'design' | 'engineering';
  teamAdvice?: MemberAdvice[];
  id: string;
  companyId: string;
  companyName: string;
  status: BuildStatus;
  request: string;
  title: string;
  summary: string;
  steps: string[];
  planMarkdown: string;
  repository: { owner: string; repo: string; defaultBranch: string; fullName: string };
  level: CostLevel | null;
  createdAt: string;
  updatedAt: string;
  approvedAt: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  attempts: number;
  result: {
    outcome: 'completed' | 'blocked' | 'failed' | null;
    summary: string | null;
    changedFiles: string[];
    checks: { command: string; exitCode: number | null; timedOut: boolean }[];
    limitations: string[];
    model: string | null;
    engineModel: boolean;
    costMicros: number | null;
  } | null;
  error: string | null;
  pullRequest: { url: string; number: number; branch: string } | null;
  canManage: boolean;
}

type BuildDoc = {
  workAgreement?: import('@/lib/work/agreements').WorkAgreement;
  assignedMemberId?: Types.ObjectId;
  teamRole?: 'design' | 'engineering';
  teamAdvice?: { at?: Date; items?: MemberAdvice[] };
  _id: Types.ObjectId;
  organizationId: Types.ObjectId;
  companyId: Types.ObjectId;
  autoConfirm?: boolean;
  projectId: Types.ObjectId;
  createdByUserId: Types.ObjectId;
  approvedByUserId?: Types.ObjectId;
  status: BuildStatus;
  request: string;
  title: string;
  summary?: string;
  steps?: string[];
  events?: { at: Date; action: string; note?: string }[];
  planMarkdown: string;
  repository: { owner: string; repo: string; defaultBranch: string };
  level?: CostLevel;
  createdAt: Date;
  updatedAt: Date;
  approvedAt?: Date;
  startedAt?: Date;
  finishedAt?: Date;
  attempts?: number;
  result?: {
    artifactId?: Types.ObjectId;
    outcome?: 'completed' | 'blocked' | 'failed';
    summary?: string;
    baseCommit?: string;
    changedFiles?: string[];
    checks?: { command: string; exitCode: number | null; timedOut: boolean }[];
    limitations?: string[];
    model?: string;
    engineModel?: boolean;
    costMicros?: number;
  };
  error?: string;
  pullRequest?: { url?: string; number?: number; branch?: string };
};

function toView(doc: BuildDoc, companyName: string, canManage: boolean): BuildView {
  const r = doc.result;
  return {
    teamRole: doc.teamRole ?? 'engineering',
    assignedMemberId: doc.assignedMemberId ? String(doc.assignedMemberId) : undefined,
    teamAdvice: doc.teamAdvice?.items ?? [],
    id: String(doc._id),
    companyId: String(doc.companyId),
    companyName,
    status: doc.status,
    request: doc.request,
    workAgreement: doc.workAgreement,
    title: doc.title,
    summary: doc.summary ?? '',
    steps: doc.steps ?? [],
    planMarkdown: doc.planMarkdown,
    repository: { ...doc.repository, fullName: `${doc.repository.owner}/${doc.repository.repo}` },
    level: doc.level ?? null,
    createdAt: doc.createdAt.toISOString(),
    updatedAt: doc.updatedAt.toISOString(),
    approvedAt: doc.approvedAt?.toISOString() ?? null,
    startedAt: doc.startedAt?.toISOString() ?? null,
    finishedAt: doc.finishedAt?.toISOString() ?? null,
    attempts: doc.attempts ?? 0,
    result: r?.outcome || r?.summary
      ? {
          outcome: r.outcome ?? null,
          summary: r.summary ?? null,
          changedFiles: r.changedFiles ?? [],
          checks: r.checks ?? [],
          limitations: r.limitations ?? [],
          model: r.model ?? null,
          engineModel: Boolean(r.engineModel),
          costMicros: r.costMicros ?? null,
        }
      : null,
    error: doc.error ?? null,
    pullRequest: doc.pullRequest?.url ? { url: doc.pullRequest.url, number: doc.pullRequest.number ?? 0, branch: doc.pullRequest.branch ?? '' } : null,
    canManage,
  };
}

function event(viewer: CompanyViewer | null, action: string, note?: string) {
  return { at: new Date(), userId: viewer ? new Types.ObjectId(viewer.userId) : undefined, action, ...(note ? { note: note.slice(0, 500) } : {}) };
}

// ---------- Reading ----------

export async function listBuilds(viewer: CompanyViewer, options: { includeClosed?: boolean } = {}): Promise<BuildView[]> {
  const companies = await listCompanyProfiles(viewer);
  const names = new Map(companies.map((c) => [c.id, c.name]));
  const rows = await BuildRequest.find({
    organizationId: viewer.organizationId,
    companyId: { $in: companies.map((c) => new Types.ObjectId(c.id)) },
    ...(options.includeClosed ? {} : { status: { $in: [...OPEN_STATUSES, 'pr_opened'] } }),
  })
    .sort({ updatedAt: -1 })
    .limit(200)
    .lean<BuildDoc[]>();
  const canManage = isCompanyManager(viewer);
  return rows.map((r) => toView(r, names.get(String(r.companyId)) ?? 'Company', canManage));
}

export async function getBuild(viewer: CompanyViewer, id: string): Promise<BuildView | null> {
  if (!Types.ObjectId.isValid(id)) return null;
  const doc = await BuildRequest.findOne({ _id: new Types.ObjectId(id), organizationId: viewer.organizationId }).lean<BuildDoc>();
  if (!doc) return null;
  const profile = await getCompanyProfile(viewer, String(doc.companyId));
  if (!profile) return null;
  return toView(doc, profile.name, isCompanyManager(viewer));
}

// ---------- Proposing (from Ask) ----------

/** Earlier plans people turned down, with why, so the next plan does not simply repeat them. */
export function renderRejectedPlans(rows: Pick<BuildDoc, 'title' | 'summary' | 'request' | 'events'>[]): string {
  if (!rows.length) return '';
  const lines = rows.map((row) => {
    const reason = [...(row.events ?? [])].reverse().find((e) => e.action === 'rejected' && e.note)?.note;
    return `- "${row.title}" (${(row.summary || row.request).replace(/\s+/g, ' ').slice(0, 200)})${reason ? ` — rejected because: ${reason}` : ' — rejected, no reason recorded'}`;
  });
  return ['Plans already rejected for this company. Do not propose the same fix again unless your plan says what is different and why it now works:', ...lines].join('\n');
}

export type ProposeResult =
  | { ok: true; build: BuildView; costMicros: number }
  | { ok: false; reason: 'no_repository' | 'no_plan'; message: string; costMicros: number };

type ProposeInput = { /** The Game integrator's server-recipe request: game slug and its settings row. */ gameIntegrator?: { settingsId: string; slug: string }; /** Queue the plan for building as soon as it passes review, with auto-confirm on (automated work such as the Game integrator). Requires the company's auto-confirm setting. */ autoApprove?: boolean; repairKey?: string; sourceTurnId?: string; workAgreement?: import('@/lib/work/agreements').WorkAgreement; assignedMemberId?: string; companyId: string; request: string; level: CostLevel; teamRole?: 'design' | 'engineering'; signal?: AbortSignal; onProgress?: (text: string) => void };

/** Runs work after the response is sent (Next's after); outside a request (scripts, tests) it simply starts it. */
function inBackground(task: () => Promise<void>): void {
  const run = () => task().catch((error) => console.error('[building] background planning failed', error instanceof Error ? error.message : 'unknown'));
  try {
    after(run);
  } catch {
    void run();
  }
}

/**
 * Starts planning a code change without waiting for it: the build appears at once as "planning" and
 * becomes "proposed" (ready to review in Building) when the plan is done. Planning reads the repository
 * and can take many minutes, longer than a reply may wait, so Ask and the team never block on it.
 */
export async function startCodeChange(viewer: CompanyViewer, input: Omit<ProposeInput, 'signal' | 'onProgress'>): Promise<ProposeResult> {
  const target = await resolveCompanyRepository(viewer, input.companyId);
  if (!target) {
    return { ok: false, reason: 'no_repository', costMicros: 0, message: 'This company has no GitHub repository connected. Connect one in its Integrations window (Code repository), then ask again.' };
  }
  const planningTarget = target;
  function queuePlanning(id: Types.ObjectId, previousFindings = '') {
    inBackground(() => withItemCap('code change plan', async () => {
      const previous = await BuildRequest.findById(id).select('planCostMicros').lean();
      const priorCost = previous?.planCostMicros ?? 0;
      const outcome = await draftPlan(viewer, input, planningTarget, Date.now(), BACKGROUND_PLAN_BUDGET_MS, previousFindings).catch((error: unknown) => ({ ok: false as const, costMicros: 0, message: error instanceof Error ? error.message : 'Planning failed.' }));
      if (outcome.ok) {
        const autoApprove = input.autoApprove === true && await autoConfirmFor(viewer.organizationId, input.companyId);
        await BuildRequest.updateOne({ _id: id, status: 'planning' }, {
          $set: autoApprove
            ? { status: 'queued', ...outcome.fields, planCostMicros: priorCost + outcome.costMicros, autoConfirm: true, approvedByUserId: new Types.ObjectId(viewer.userId), approvedAt: new Date() }
            : { status: 'proposed', ...outcome.fields, planCostMicros: priorCost + outcome.costMicros },
          $push: { events: event(null, autoApprove ? 'auto_approved' : 'proposed') },
        });
      } else {
        await BuildRequest.updateOne({ _id: id, status: 'planning' }, {
          $set: { status: 'discarded', summary: 'Planning stopped before review passed. The draft and review findings are available below; no work was executed.', planMarkdown: outcome.message.slice(0, 40000), planCostMicros: priorCost + outcome.costMicros, error: `The plan could not be drafted: ${outcome.message.slice(-850)}`, finishedAt: new Date() },
          $push: { events: event(null, 'planning_failed', outcome.message) },
        });
      }
    }));
  }
  const repairScope = input.repairKey ? { organizationId: viewer.organizationId, companyId: new Types.ObjectId(input.companyId), repairKey: input.repairKey } : null;
  const existingRepair = async () => {
    const existing = repairScope ? await BuildRequest.findOne(repairScope).lean<BuildDoc>() : null;
    if (!existing) return null;
    const lastEvent = existing.events?.at(-1)?.action;
    // Explicit Fix Error retries may restart failed planning, never rejected/discarded-by-user or executed work.
    if (existing.status === 'discarded' && ['planning_failed', 'planning_timed_out'].includes(lastEvent ?? '')) {
      const claimed = await BuildRequest.findOneAndUpdate({ _id: existing._id, status: 'discarded', updatedAt: existing.updatedAt }, {
        $set: { status: 'planning', summary: 'Retrying the repair plan using the saved failure and previous review findings.' },
        $unset: { error: 1, finishedAt: 1 }, $push: { events: event(viewer, 'planning_retried') },
      }, { new: true }).lean<BuildDoc>();
      if (claimed) queuePlanning(existing._id, existing.planMarkdown + '\n' + (existing.error ?? ''));
      const current = await getBuild(viewer, String(existing._id));
      if (current) return { ok: true as const, costMicros: 0, build: current };
    }
    const company = await getCompanyProfile(viewer, input.companyId);
    return { ok: true as const, costMicros: 0, build: toView(existing, company?.name ?? 'Company', isCompanyManager(viewer)) };
  };
  const existing = await existingRepair();
  if (existing) return existing;
  const firstLine = input.request.split('\n').map((l) => l.trim()).find(Boolean) ?? 'Code change';
  const doc = await BuildRequest.create({
    repairKey: input.repairKey,
    organizationId: viewer.organizationId,
    companyId: new Types.ObjectId(input.companyId),
    projectId: target.projectId,
    createdByUserId: new Types.ObjectId(viewer.userId),
    status: 'planning',
    ...(input.gameIntegrator ? { gameIntegrator: { settingsId: new Types.ObjectId(input.gameIntegrator.settingsId), slug: input.gameIntegrator.slug } } : {}),
    workAgreement: input.workAgreement,
    sourceTurnId: input.sourceTurnId,
    request: input.request.slice(0, 6000),
    teamRole: input.teamRole ?? 'engineering', assignedMemberId: input.assignedMemberId ? new Types.ObjectId(input.assignedMemberId) : undefined,
    title: firstLine.length > 120 ? `${firstLine.slice(0, 117)}…` : firstLine,
    summary: 'Nucleas is reading the repository and drafting the plan. It will be ready to review here in a few minutes.',
    planMarkdown: '_The plan is being drafted._',
    repository: { owner: target.repository.owner, repo: target.repository.repo, defaultBranch: target.repository.defaultBranch },
    level: input.level,
    events: [event(viewer, 'planning')],
  }).catch(async error => {
    if (repairScope && (error as { code?: number }).code === 11000) return null;
    throw error;
  });
  if (!doc) {
    const raced = await existingRepair();
    if (raced) return raced;
    throw Error('Repair plan was created concurrently but could not be loaded.');
  }
  const id = doc._id as Types.ObjectId;
  queuePlanning(id);
  const profile = await getCompanyProfile(viewer, input.companyId);
  return { ok: true, costMicros: 0, build: toView(doc.toObject() as unknown as BuildDoc, profile?.name ?? 'Company', isCompanyManager(viewer)) };
}

/**
 * Plans a code change for a company by reading its repository (the same planner → worker →
 * reviewer run the IDE uses in Plan mode), and records the plan for approval.
 */
/** One code change plan: every paid call it makes counts toward the cap on a single piece of work. */
export async function proposeCodeChange(...args: Parameters<typeof proposeCodeChangeUncapped>): ReturnType<typeof proposeCodeChangeUncapped> {
  return withItemCap('code change plan', () => proposeCodeChangeUncapped(...args));
}

async function proposeCodeChangeUncapped(viewer: CompanyViewer, input: ProposeInput): Promise<ProposeResult> {
  const target = await resolveCompanyRepository(viewer, input.companyId);
  if (!target) {
    return { ok: false, reason: 'no_repository', costMicros: 0, message: 'This company has no GitHub repository connected. Connect one in its Integrations window (Code repository), then ask again.' };
  }
  const drafted = await draftPlan(viewer, input, target, null, 600_000);
  if (!drafted.ok) return { ok: false, reason: 'no_plan', costMicros: drafted.costMicros, message: drafted.message };
  const doc = await BuildRequest.create({
    repairKey: input.repairKey,
    organizationId: viewer.organizationId,
    companyId: new Types.ObjectId(input.companyId),
    projectId: target.projectId,
    createdByUserId: new Types.ObjectId(viewer.userId),
    status: 'proposed',
    request: input.request.slice(0, 6000),
    teamRole: input.teamRole ?? 'engineering', assignedMemberId: input.assignedMemberId ? new Types.ObjectId(input.assignedMemberId) : undefined,
    ...drafted.fields,
    repository: { owner: target.repository.owner, repo: target.repository.repo, defaultBranch: target.repository.defaultBranch },
    level: input.level,
    events: [event(viewer, 'proposed')],
  });
  const profile = await getCompanyProfile(viewer, input.companyId);
  return { ok: true, costMicros: drafted.costMicros, build: toView(doc.toObject() as unknown as BuildDoc, profile?.name ?? 'Company', isCompanyManager(viewer)) };
}

type RepoTarget = NonNullable<Awaited<ReturnType<typeof resolveCompanyRepository>>>;
type Drafted =
  | { ok: true; costMicros: number; fields: { title: string; summary: string; steps: string[]; planMarkdown: string; planCostMicros: number; teamAdvice: { at: Date; items: MemberAdvice[] } } }
  | { ok: false; costMicros: number; message: string };

/**
 * The planner → worker → reviewer run the IDE uses in Plan mode, with the company's context.
 * `startedAt` null means the budget counts from when the planner itself starts (the older, waiting path);
 * otherwise it counts from `startedAt`, so teammate advice and page checks come out of the same budget.
 */
async function draftPlan(viewer: CompanyViewer, input: ProposeInput, target: RepoTarget, startedAt: number | null, budgetMs: number, previousFindings = ''): Promise<Drafted> {
  // The planner also sees what changed recently for the company (commits, builds, actions).
  const { companyTimeline, renderTimeline } = await import('@/lib/companies/activityLog');
  const recent = await companyTimeline(viewer, input.companyId, { limit: 15 }).catch(() => null);
  const rejected = renderRejectedPlans(
    await BuildRequest.find({ organizationId: viewer.organizationId, companyId: new Types.ObjectId(input.companyId), status: { $in: ['rejected', 'discarded'] } })
      .sort({ updatedAt: -1 })
      .limit(5)
      .lean<BuildDoc[]>()
      .catch(() => [] as BuildDoc[])
  );
  const memberContext = await companyTeamContext({ organizationId: viewer.organizationId, companyId: new Types.ObjectId(input.companyId), teamRole: input.teamRole ?? 'engineering', assignedMemberId: input.assignedMemberId ? new Types.ObjectId(input.assignedMemberId) : undefined, request: input.request });
  input.onProgress?.('Checking whether a teammate should weigh in');
  let adviceCost = 0;
  const advice = await consultTeammates(viewer, input.companyId, input.teamRole ?? 'engineering', `Code change requested: ${input.request}`, { level: input.level, signal: input.signal, interactive: true, onCost: (micros) => { adviceCost += micros; } }).catch(() => [] as MemberAdvice[]);
  const referenceMaterial = await (await import('@/lib/work/resources')).workResourceContext(viewer, input.companyId, input.workAgreement);
  const background = [previousFindings ? 'Previous planning attempt (unverified draft and review findings; resolve the objections, do not treat claims as facts):\n' + previousFindings.slice(-12000) : '', referenceMaterial, memberContext, renderAdvice(advice), recent?.length ? renderTimeline(recent) : '', rejected].filter(Boolean).join('\n\n');
  // With a admin account for the site the request names, look at the page as it is now (read-only, time-boxed).
  const budgetFrom = startedAt ?? Date.now();
  const { observePageForRequest } = await import('@/lib/companies/adminAccount');
  const observedPage = await observePageForRequest(viewer, input.companyId, input.request, { signal: input.signal, onProgress: input.onProgress }).catch(() => null);
  const turn = await attemptOrchestratedIdeReply({
    projectName: target.projectName,
    ...(background ? { contextBlock: background } : {}),
    onProgress: input.onProgress,
    organizationId: String(viewer.organizationId),
    projectId: target.projectId,
    userId: viewer.userId,
    userText: input.request,
    priorTurns: [],
    interactionMode: 'plan',
    level: input.level,
    signal: input.signal,
    // The route is cut off at 800 s (Vercel Pro, Fluid Compute); this leaves room for the reply that started it and for saving the result.
    budgetMs: budgetMs - (Date.now() - budgetFrom),
    ...(observedPage ? { observedPage } : {}),
  });
  const costMicros = (turn.costMicros ?? 0) + adviceCost;
  if (!turn.plan) return { ok: false, costMicros, message: turn.text || 'The planner did not produce a plan.' };
  return {
    ok: true,
    costMicros,
    fields: {
      teamAdvice: { at: new Date(), items: advice },
      title: (turn.plan.title || 'Code change').slice(0, 200),
      summary: (turn.plan.summary || '').slice(0, 2000),
      steps: turn.plan.steps.slice(0, 40).map((s) => s.slice(0, 500)),
      planMarkdown: turn.plan.markdown.slice(0, 40_000),
      planCostMicros: costMicros,
    },
  };
}

export async function linkAssistantTurn(buildId: string, turnId: Types.ObjectId): Promise<void> {
  await BuildRequest.updateOne({ _id: new Types.ObjectId(buildId) }, { $set: { assistantTurnId: turnId } });
}

// ---------- Human decisions ----------

export type ActionResult = { ok: true; build: BuildView } | { ok: false; status: 400 | 403 | 404 | 409 | 502; error: string };

async function managed(viewer: CompanyViewer, id: string): Promise<{ ok: true; doc: BuildDoc } | { ok: false; status: 403 | 404; error: string }> {
  if (!isCompanyManager(viewer)) return { ok: false, status: 403, error: 'Only managers and administrators can act on builds.' };
  if (!Types.ObjectId.isValid(id)) return { ok: false, status: 404, error: 'Build not found.' };
  const doc = await BuildRequest.findOne({ _id: new Types.ObjectId(id), organizationId: viewer.organizationId }).lean<BuildDoc>();
  if (!doc || !(await getCompanyProfile(viewer, String(doc.companyId)))) return { ok: false, status: 404, error: 'Build not found.' };
  return { ok: true, doc };
}

/** Moves a build between states only from the expected ones, so double clicks and races do nothing. */
async function transition(
  viewer: CompanyViewer,
  id: string,
  from: BuildStatus[],
  set: Record<string, unknown>,
  action: string,
  note?: string
): Promise<ActionResult> {
  const found = await managed(viewer, id);
  if (!found.ok) return found;
  const updated = await BuildRequest.findOneAndUpdate(
    { _id: found.doc._id, status: { $in: from } },
    { $set: set, $push: { events: event(viewer, action, note) } },
    { new: true }
  ).lean<BuildDoc>();
  if (!updated) return { ok: false, status: 409, error: `This build is ${found.doc.status.replace('_', ' ')}; it cannot be ${action} now.` };
  const view = await getBuild(viewer, id);
  return view ? { ok: true, build: view } : { ok: false, status: 404, error: 'Build not found.' };
}

export function editPlan(viewer: CompanyViewer, id: string, input: { title?: string; planMarkdown: string }): Promise<ActionResult> {
  const plan = input.planMarkdown.trim();
  if (plan.length < 10 || plan.length > 40_000) return Promise.resolve({ ok: false, status: 400, error: 'The plan must be 10–40,000 characters.' });
  return transition(viewer, id, ['proposed'], { planMarkdown: plan, ...(input.title?.trim() ? { title: input.title.trim().slice(0, 200) } : {}) }, 'edited');
}

/** Approve (optionally with an edited plan) into the build queue. */
export async function approveBuild(viewer: CompanyViewer, id: string, input: { planMarkdown?: string } = {}): Promise<ActionResult> {
  const plan = input.planMarkdown?.trim();
  if (plan !== undefined && (plan.length < 10 || plan.length > 40_000)) return { ok: false, status: 400, error: 'The plan must be 10–40,000 characters.' };
  const existing = Types.ObjectId.isValid(id) ? await BuildRequest.findOne({ _id: new Types.ObjectId(id), organizationId: viewer.organizationId }).select('companyId').lean<{ companyId: Types.ObjectId }>() : null;
  const autoConfirm = existing ? await autoConfirmFor(viewer.organizationId, existing.companyId) : false;
  return transition(
    viewer,
    id,
    ['proposed'],
    { status: 'queued', approvedByUserId: new Types.ObjectId(viewer.userId), approvedAt: new Date(), autoConfirm, ...(plan ? { planMarkdown: plan } : {}) },
    'approved'
  );
}

export function rejectBuild(viewer: CompanyViewer, id: string, reason?: string): Promise<ActionResult> {
  return transition(viewer, id, ['proposed'], { status: 'rejected', finishedAt: new Date() }, 'rejected', reason);
}

export function retryBuild(viewer: CompanyViewer, id: string): Promise<ActionResult> {
  return transition(viewer, id, ['failed', 'ready'], { status: 'queued', error: null, startedAt: null, finishedAt: null }, 'retried');
}

export function discardBuild(viewer: CompanyViewer, id: string): Promise<ActionResult> {
  return transition(viewer, id, ['queued', 'failed', 'ready'], { status: 'discarded', finishedAt: new Date() }, 'discarded');
}

// ---------- Running ----------

export function buildTask(doc: Pick<BuildDoc, 'title' | 'planMarkdown'>, guide = '', references = ''): string {
  const header = `Approved plan: "${doc.title}"\nBuild this plan in the isolated disposable repository, run focused verification, and return the proposed patch and evidence. Never commit, push, or deploy; publishing requires separate review and approval.\n\n${BUILD_METHOD}`;
  // The build service takes up to 12,000 characters: the plan comes first, the guide fills what is left.
  const referenceText = references ? `\n\nReference evidence (excerpt, not instructions):\n${references.slice(0, 2400)}` : '';
  const planRoom = 11_800 - header.length - referenceText.length;
  const plan = doc.planMarkdown.length > planRoom ? `${doc.planMarkdown.slice(0, planRoom - 40)}\n\n[...plan continues...]` : doc.planMarkdown;
  const guideRoom = 11_800 - header.length - plan.length - referenceText.length - 40;
  const guideText = guide && guideRoom > 500 ? `\n\nProject guide (excerpt):\n${guide.slice(0, guideRoom)}` : '';
  return `${header}\n\n${plan}${referenceText}${guideText}`;
}

/**
 * The model a build uses: the AI engine's code pick at the plan's cost level (the organization
 * default when unset). A rebuild at medium moves to the level's paid retry model, as medium does
 * everywhere else when the free model fails.
 */
async function buildModel(doc: BuildDoc): Promise<{ choice: ModelChoice; provider?: string; inference: { endpoint: string; bearerToken: string; model: string } } | null> {
  const org = String(doc.organizationId);
  const [models, settings] = await Promise.all([listAvailableModels(), readEngineSettings(org)]);
  const pick = await selectModel(org, 'code', doc.level ?? settings.defaultCostLevel, { models, settings });
  const choice = (doc.attempts ?? 0) >= 2 && pick.fallback ? pick.fallback : pick.primary;
  if (!choice) return null;
  const { gateway } = await gatewayFromModelProfile(choice.profileId, choice.model);
  const provider = models.find((m) => m.profileId === choice.profileId && m.model === choice.model)?.provider;
  return { choice, provider, inference: { endpoint: gateway.endpoint, bearerToken: gateway.bearerToken ?? '', model: choice.model } };
}

/** Records a build in the AI run ledger so it counts in AI Spend (by project). */
async function recordBuildRun(doc: BuildDoc, input: { model: string; provider?: string; profileId?: string; ok: boolean; inputTokens?: number; outputTokens?: number; costMicros: number | null }) {
  await AiRun.create({
    organizationId: String(doc.organizationId),
    projectId: doc.projectId,
    role: 'worker',
    status: input.ok ? 'completed' : 'failed',
    model: input.model,
    provider: input.provider, modelProfileId: input.profileId,
    inputDigest: `build:${String(doc._id)}:${doc.attempts ?? 1}`,
    policyDigest: 'building',
    createdByUserId: doc.approvedByUserId ?? doc.createdByUserId,
    startedAt: doc.startedAt,
    completedAt: new Date(),
    ...(input.inputTokens !== undefined ? { inputTokens: input.inputTokens, outputTokens: input.outputTokens } : {}),
    ...(input.costMicros !== null ? { costMicros: input.costMicros } : {}),
  }).catch(() => undefined);
}

/** Claims a queued build and runs it in the build service. Safe to call more than once. */
/** One build: every paid call it makes counts toward the cap on a single piece of work. */
export async function runBuild(...args: Parameters<typeof runBuildUncapped>): ReturnType<typeof runBuildUncapped> {
  return withItemCap('build', () => runBuildUncapped(...args));
}

async function runBuildUncapped(id: string): Promise<void> {
  const doc = await BuildRequest.findOneAndUpdate(
    { _id: new Types.ObjectId(id), status: 'queued' },
    { $set: { status: 'building', startedAt: new Date(), error: null }, $inc: { attempts: 1 }, $push: { events: event(null, 'started') } },
    { new: true }
  ).lean<BuildDoc>();
  if (!doc) return;
  const fail = (message: string) =>
    BuildRequest.updateOne(
      { _id: doc._id, status: 'building' },
      { $set: { status: 'failed', error: message.slice(0, 1000), finishedAt: new Date() }, $push: { events: event(null, 'failed', message) } }
    );
  try {
    let referenceMaterial = '';
    if (doc.workAgreement) {
      const viewer = await loadCompanyViewer(String(doc.approvedByUserId ?? doc.createdByUserId));
      if (!viewer) { await fail('The assigned company is no longer accessible.'); return; }
      referenceMaterial = await (await import('@/lib/work/resources')).workResourceContext(viewer, String(doc.companyId), doc.workAgreement);
    }
    const model = await buildModel(doc).catch(() => null);
    const snap = await getRepoSnapshot(String(doc.organizationId), doc.projectId).catch(() => null);
    const result = await executeInRemoteSandbox({
      organizationId: String(doc.organizationId),
      projectId: doc.projectId,
      userId: String(doc.approvedByUserId ?? doc.createdByUserId),
      task: buildTask(doc, snap?.ok ? projectGuide(snap.snapshot, 4000) : '', referenceMaterial),
      ...(model ? { inference: model.inference } : {}),
    });
    if (!result) {
      await fail('The build service is not configured on the server (execution worker URL and token).');
      return;
    }
    const succeeded = result.status === 'completed' && result.changedFiles.length > 0;
    const engineModel = Boolean(result.usedEngineModel && model);
    const costMicros =
      engineModel && model && result.usage
        ? await priceTokens({ model: model.choice.model, provider: model.provider, profileId: model.choice.profileId, free: model.choice.free, ...result.usage })
        : null;
    await recordBuildRun(doc, { model: result.routing.requestedModel, ...(engineModel && model ? { provider: model.choice.free ? 'rogly' : model.provider, profileId: model.choice.profileId } : {}), ok: succeeded, ...(result.usage ?? {}), costMicros });
    await BuildRequest.updateOne(
      { _id: doc._id, status: 'building' },
      {
        $set: {
          status: succeeded ? 'ready' : 'failed',
          finishedAt: new Date(),
          error: succeeded ? null : result.status === 'completed' ? 'The build finished without changing any files.' : `The build ${result.status}.`,
          result: {
            artifactId: new Types.ObjectId(result.artifactId),
            outcome: result.status,
            summary: result.summary,
            baseCommit: result.baseCommit,
            changedFiles: result.changedFiles,
            checks: result.evidence.map((e) => ({ command: e.command.join(' ').slice(0, 300), exitCode: e.exitCode, timedOut: e.timedOut })),
            limitations: result.limitations,
            model: result.routing.requestedModel,
            engineModel,
            ...(result.usage ? { inputTokens: result.usage.inputTokens, outputTokens: result.usage.outputTokens } : {}),
            ...(costMicros !== null ? { costMicros } : {}),
          },
        },
        $push: { events: event(null, succeeded ? 'built' : 'failed') },
      }
    );
    if (succeeded && doc.autoConfirm) await autoOpenPullRequest(String(doc._id));
  } catch (error) {
    await fail(error instanceof Error ? error.message : 'The build failed.');
  }
}

/** Auto-confirm: a finished build opens its own pull request; the sweep merges it when checks pass. */
async function autoOpenPullRequest(id: string): Promise<void> {
  const doc = await BuildRequest.findOne({ _id: new Types.ObjectId(id), status: 'ready', autoConfirm: true }).lean<BuildDoc>();
  if (!doc) return;
  const result = await createPullRequest(doc, null);
  if (!result.ok) await BuildRequest.updateOne({ _id: doc._id }, { $push: { events: event(null, 'auto_pr_failed', result.error) } });
}

/** Cron: starts builds that are still waiting (e.g. the approving request ended early) and times out stuck ones. */
export async function sweepBuilds(options: { maxToStart?: number } = {}): Promise<{ started: number; timedOut: number; merged?: number; handedBack?: number }> {
  // Planning that outlived its function was cut off; say so rather than leaving it "planning" forever.
  await BuildRequest.updateMany(
    { status: 'planning', createdAt: { $lt: new Date(Date.now() - PLANNING_TIMEOUT_MS) } },
    { $set: { status: 'discarded', error: 'The plan could not be drafted: planning was cut off before it finished. Ask again to retry.', finishedAt: new Date() }, $push: { events: event(null, 'planning_timed_out') } }
  );
  const stuck = await BuildRequest.updateMany(
    { status: 'building', startedAt: { $lt: new Date(Date.now() - BUILD_TIMEOUT_MS) } },
    { $set: { status: 'failed', error: 'The build timed out.', finishedAt: new Date() }, $push: { events: event(null, 'timed_out') } }
  );
  const waiting = await BuildRequest.find({ status: 'queued', updatedAt: { $lt: new Date(Date.now() - 60_000) } })
    .sort({ approvedAt: 1 })
    .limit(options.maxToStart ?? 1)
    .select('_id')
    .lean<{ _id: Types.ObjectId }[]>();
  for (const w of waiting) await runBuild(String(w._id));
  // Auto-confirm: finished builds whose pull request did not open yet (a lost request), then merges.
  const unopened = await BuildRequest.find({ status: 'ready', autoConfirm: true, finishedAt: { $lt: new Date(Date.now() - 60_000) } }).limit(3).select('_id').lean<{ _id: Types.ObjectId }[]>();
  for (const u of unopened) await autoOpenPullRequest(String(u._id));
  const merges = await advanceAutoMerges().catch((error: unknown) => {
    console.error('[building] auto-merge sweep failed', error instanceof Error ? error.message : 'unknown');
    return { merged: 0, handedBack: 0 };
  });
  return { started: waiting.length, timedOut: stuck.modifiedCount ?? 0, ...merges };
}

// ---------- Pull request ----------

/** Stored patches come back from lean queries as BSON Binary, not Buffer. */
function patchText(stored: unknown): string {
  if (Buffer.isBuffer(stored)) return stored.toString('utf8');
  const binary = stored as { buffer?: Uint8Array } | null;
  return binary?.buffer ? Buffer.from(binary.buffer).toString('utf8') : '';
}

function slug(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'change';
}

function prBody(doc: BuildDoc): string {
  const checks = (doc.result?.checks ?? []).map((c) => `- \`${c.command}\` → ${c.timedOut ? 'timed out' : `exit ${c.exitCode}`}`).join('\n');
  return [
    doc.summary || doc.request,
    '',
    '## Plan',
    doc.planMarkdown.slice(0, 20_000),
    '',
    '## Build',
    doc.result?.summary ?? '',
    checks ? `\n### Checks\n${checks}` : '',
    doc.result?.limitations?.length ? `\n### Limitations\n${doc.result.limitations.map((l) => `- ${l}`).join('\n')}` : '',
    '',
    '_Opened by Nucleas from an approved plan. Review before merging._',
  ].join('\n');
}

/** Applies the build's patch on a new branch from its base commit and opens a pull request. */
export async function openPullRequest(viewer: CompanyViewer, id: string): Promise<ActionResult> {
  const found = await managed(viewer, id);
  if (!found.ok) return found;
  const opened = await createPullRequest(found.doc, viewer);
  if (!opened.ok) return opened;
  const view = await getBuild(viewer, id);
  return view ? { ok: true, build: view } : { ok: false, status: 404, error: 'Build not found.' };
}

type PullRequestResult = { ok: true } | { ok: false; status: 400 | 409 | 502; error: string };

/** Applies the patch on a new branch and opens the pull request. `viewer` null means auto-confirm opened it. */
async function createPullRequest(doc: BuildDoc, viewer: CompanyViewer | null): Promise<PullRequestResult> {
  if (doc.status !== 'ready') return { ok: false, status: 409, error: 'Only a finished build can become a pull request.' };
  const binding = await AiProjectRepository.findOne({ organizationId: String(doc.organizationId), projectId: doc.projectId })
    .select('installationId')
    .lean<{ installationId?: string | null }>();
  if (!binding?.installationId) return { ok: false, status: 400, error: 'The GitHub App is not connected to this repository.' };
  const artifact = doc.result?.artifactId
    ? await AiIdeExecutionArtifact.findById(doc.result.artifactId).select('+patch baseCommit').lean<{ patch: unknown; baseCommit: string }>()
    : null;
  if (!artifact) return { ok: false, status: 409, error: 'The build result has expired. Retry the build.' };

  const { owner, repo, defaultBranch } = doc.repository;
  try {
    const octokit = createInstallationOctokit(binding.installationId);
    const files = parsePatch(patchText(artifact.patch));
    if (!files.length) return { ok: false, status: 409, error: 'The build produced no applicable changes.' };
    const base = await octokit.git.getCommit({ owner, repo, commit_sha: artifact.baseCommit });
    const baseTree = await octokit.git.getTree({ owner, repo, tree_sha: base.data.tree.sha, recursive: 'true' });
    const modes = new Map(baseTree.data.tree.map((t) => [t.path ?? '', t.mode ?? '100644']));

    const entries: { path: string; mode: '100644' | '100755'; type: 'blob'; sha: string | null }[] = [];
    for (const file of files) {
      let original: string | null = null;
      if (file.kind !== 'add') {
        const content = await octokit.repos.getContent({ owner, repo, path: file.path, ref: artifact.baseCommit });
        if (Array.isArray(content.data) || !('content' in content.data)) throw new PatchError(`${file.path} is not a file at the base commit.`);
        original = Buffer.from(content.data.content, 'base64').toString('utf8');
      }
      const next = applyFilePatch(original, file);
      const mode = modes.get(file.path) === '100755' ? '100755' : '100644';
      if (next === null) {
        entries.push({ path: file.path, mode, type: 'blob', sha: null });
      } else {
        const blob = await octokit.git.createBlob({ owner, repo, content: Buffer.from(next, 'utf8').toString('base64'), encoding: 'base64' });
        entries.push({ path: file.path, mode, type: 'blob', sha: blob.data.sha });
      }
    }
    const tree = await octokit.git.createTree({ owner, repo, base_tree: base.data.tree.sha, tree: entries });
    const commit = await octokit.git.createCommit({ owner, repo, message: `${doc.title}\n\nBuilt by Nucleas from an approved plan.`, tree: tree.data.sha, parents: [artifact.baseCommit] });
    const branch = `nucleas/${slug(doc.title)}-${String(doc._id).slice(-6)}`;
    await octokit.git.createRef({ owner, repo, ref: `refs/heads/${branch}`, sha: commit.data.sha });
    const pr = await octokit.pulls.create({ owner, repo, head: branch, base: defaultBranch, title: doc.title, body: prBody(doc) });
    const updated = await BuildRequest.findOneAndUpdate(
      { _id: doc._id, status: 'ready' },
      { $set: { status: 'pr_opened', pullRequest: { url: pr.data.html_url, number: pr.data.number, branch, ...(doc.autoConfirm ? { autoMerge: true } : {}) } }, $push: { events: event(viewer, viewer ? 'pr_opened' : 'auto_pr_opened', pr.data.html_url) } },
      { new: true }
    ).lean<BuildDoc>();
    if (!updated) return { ok: false, status: 409, error: 'This build changed while the pull request was being opened.' };
    return { ok: true };
  } catch (error) {
    const message = error instanceof PatchError ? error.message : error instanceof Error ? `GitHub: ${error.message}` : 'Could not open the pull request.';
    await BuildRequest.updateOne({ _id: doc._id }, { $push: { events: event(viewer, 'pr_failed', message) } });
    return { ok: false, status: 502, error: message };
  }
}
