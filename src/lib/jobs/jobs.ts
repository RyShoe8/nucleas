import { jobAttentionStates } from '@/lib/attention/jobDismissal';
import { resultRevisionMatch } from '@/lib/work/resultDraft';
import { withWorkBudget, WorkBudgetUnavailable } from '@/lib/work/budgets';
import { WorkBudget } from '@/lib/models/WorkBudget';
import { TEAM, teamRoleFor, type TeamRole } from '@/lib/companies/teamRoles';
import { CompanyTeam } from '@/lib/models/CompanyTeam';
import { companyTeamContext } from '@/lib/companies/teamContext';
import { renderAdvice, teamAdviceForJob, type MemberAdvice, type TeamEvent } from '@/lib/companies/teamConsult';
import { PublishDelivery, PublishItem } from '@/lib/models/Publishing';
import { importCasinoDrafts } from '@/lib/casinoDiscovery/service';
import { retryDatabaseRead, retryIdempotentWrite } from '@/lib/db/retryRead';
import type { ModelStep } from '@/lib/jobs/modelPath';
import 'server-only';
import { teammateNames } from '@/lib/companies/teammates';
import { publishingConfigSchema } from '@/lib/publishing/config';
import { manualArtifact } from './output';
import { brandVoiceDesign } from './templates/brandVoice';
import { generatedVoice, saveGeneratedVoice } from '@/lib/brandVoice/service';
import { Types } from 'mongoose';
import { aiTransaction } from '@/lib/ai/control/transaction';
import { Job, JobRun, type JobRunProgressStage, type JobRunStatus, type JobStatus } from '@/lib/models/Job';
import { resolveCompanyRepository } from '@/lib/building/companyCode';
import { assistantLedgerProjectId } from '@/lib/ai/company/assistantLedger';
import { workTrace } from './workTrace';
import { AiBudget } from '@/lib/models/AiControl';
import { loadCompanyViewer, getCompanyProfile, isCompanyManager, listCompanyProfiles, type CompanyViewer } from '@/lib/companies/companyProfile';
import { archivedCompanyIds } from '@/lib/companies/archive';
import { readEngineSettings, type CostLevel } from '@/lib/ai/engine/select';
import type { ProgressFn } from '@/lib/ai/progress';
import { designJob, type PlanningCheckpoint } from './designer';
import { reliabilityEnabled } from './reliabilityFlags';
import { decisionBlocker, retryReviewAt } from './decisionRecovery';
import { executeJobRun, monthSpendMicros } from './runner';
import { DELIVERY_LABEL, RUNNABLE_DELIVERY, deliveryRunnable, jobDesignSchema, type JobDesign, type JobRunOutput, type RecordIssue } from './schema';
import { waitForLead } from './leadStock';
import { nextScheduledAt } from './schedule';
import { jobScheduleSchema } from './schema';
import { readGoalProgress } from './goalProgress';
import { linkBuildingConfigSchema, linkBuildingDesign } from './templates/linkBuilding';
import { DEFAULT_LINK_SETTINGS, type LinkBuildingSettings } from './linkSettings';
import type { SubmissionContact } from '@/lib/submissions/contact';
import { validateSubmissionContact } from '@/lib/submissions/inboxes';
import { signatureOutreachDesign } from './templates/signatureOutreach';
import { seoBriefConfigSchema, seoBriefDesign } from './templates/seoBrief';
import { approvedSeoBrief, saveGeneratedSeoBrief } from './seoBriefs';
import { marketingPlanConfigSchema, marketingPlanDesign } from './templates/marketingPlan';
import { approvedMarketingPlan, saveGeneratedMarketingPlan } from './marketingPlans';
import Project from '@/lib/models/Project';
import { bulkDecideRunOpportunities, listLinkOpportunities, submittedSites, type SubmittedSite, type LinkOpportunityView } from './linkOpportunities';
import { PropertyOverview, PropertyPage } from '@/lib/models/PropertyOverview';
import { PROPERTY_OVERVIEW_QUEUE_OWNER } from '@/lib/propertyOverview/job';
import { cancelPropertyOverviewForJob } from '@/lib/propertyOverview/crawler';
import { initialRunLease } from './runLifecycle';
import { launchProposal, refreshLaunchGuidance } from '@/lib/publishing/gameLaunch';
import { editDelivery, finishMarkedPost, markPosted, markPostedOnly, postDeliveryNow, publishingView, refillAdminDelivery, startLaunchRewrite, removeSkippedDelivery, skipDelivery, takeBaseline, type PublishingView } from '@/lib/publishing/engine';
import { createPublishingJob, updatePublishingSettings } from '@/lib/publishing/setup';
import type { ConfirmedUnderstanding } from './designer';
import { historyEvent } from '@/lib/work/historyEvent';

/**
 * Jobs: Nucleas designs them, a manager approves them (choosing review or automatic completion),
 * a dry run shows a sample, then real runs deliver results.
 */

const OPEN: JobStatus[] = ['designing', 'needs_answers', 'proposed', 'testing', 'ready', 'active', 'paused', 'failed'];
/** Backward-compatible timeout for runs created before explicit leases were introduced. */
const STUCK_MS = 20 * 60 * 1000;

export interface JobRunView {
  plainReason?: string | null;
  outcomeKind?: 'research_progress';
  editorRevision?: number;
  editHistory?: ({ revision: number; output: JobRunOutput; editedAt: string } & Pick<JobRunView, 'issues' | 'review' | 'quality'>)[];
  quality?: import('@/lib/ai/research/contentQuality').ContentQuality;
  adminDraftLinks?: string[];
  id: string;
  dryRun: boolean;
  status: JobRunStatus;
  attempt: number;
  startedAt: string;
  finishedAt: string | null;
  heartbeatAt: string | null;
  progress: string[];
  progressState: { stage: JobRunProgressStage; label: string; percent: number; updatedAt: string };
  output: JobRunOutput | null;
  issues: RecordIssue[];
  review: { verdict: 'pass' | 'fail'; notes: string; model: string } | null;
  costMicros: number;
  researchProgress?: { discovered?: number; opened?: number; recalled?: number; needsCheck?: number; verified?: number; searchDown?: boolean };
  modelPath: ModelStep[];
  costUnknown: boolean;
  error: string | null;
}

export interface JobView {
  attentionDismissed?: boolean;
  attentionRunToken?: string;
  responsibilityId?: string;
  assignedMemberId?: string;
  ownerName?: string;
  workAgreement?: import('@/lib/work/agreements').WorkAgreement;
  teamRole?: TeamRole;
  /** Teammates the owner asked before starting, and what they said. */
  teamAdvice?: MemberAdvice[];
  /** The team's exchange as it happens, newest last. */
  teamLog?: (TeamEvent & { at: string })[];
  id: string;
  companyId: string;
  projectId: string | null;
  companyName: string;
  /** The company's manually entered subreddit (no r/), for copy-and-paste Reddit posting. */
  companySubreddit: string | null;
  status: JobStatus;
  request: string;
  design: JobDesign | null;
  designIssues?: string[];
  answers: Record<string, { option?: string; text?: string }>;
  completion: 'review' | 'automatic' | null;
  linkBuilding?: LinkBuildingSettings;
  submissionContact?: SubmissionContact;
  level: CostLevel | null;
  spentThisMonthMicros: number;
  deliveryLabel: string | null;
  /** The chosen delivery method can run today (others need their one-time setup first). */
  deliveryRunnable: boolean;
  waitingForPlanBudget?: boolean;
  planRetryAt?: string;
  createdAt: string;
  updatedAt: string;
  lastRunAt: string | null;
  nextRunAt: string | null;
  goalProgress?: Awaited<ReturnType<typeof readGoalProgress>>;
  error: string | null;
  runs: JobRunView[];
  canManage: boolean;
  opportunities: LinkOpportunityView[];
  submittedSites?: SubmittedSite[] | null;
  /** Publishing jobs: channels, notify list and the posts waiting for a person. */
  publishing: PublishingView | null;
}

type JobLean = {
  leadStock?: { checkedAt?: Date; ready?: number; unchecked?: number; waitingSince?: Date; exhaustedAt?: Date };
  responsibilityId?: Types.ObjectId;
  assignedMemberId?: Types.ObjectId;
  ownerName?: string;
  workAgreement?: import('@/lib/work/agreements').WorkAgreement;
  teamRole?: TeamRole;
  teamAdvice?: { at?: Date; items?: MemberAdvice[] };
  teamLog?: (TeamEvent & { at: Date })[];
  _id: Types.ObjectId;
  understanding?: ConfirmedUnderstanding;
  approvedUpFront?: { userId: Types.ObjectId; at: Date; completion: 'review' | 'automatic' };
  organizationId: Types.ObjectId;
  companyId: Types.ObjectId;
  projectId?: Types.ObjectId;
  createdByUserId: Types.ObjectId;
  status: JobStatus;
  request: string;
  design?: unknown;
  answers?: Record<string, { option?: string; text?: string }>;
  completion?: 'review' | 'automatic';
  linkBuilding?: LinkBuildingSettings & { enabledAt?: Date };
  submissionContact?: SubmissionContact;
  level?: CostLevel;
  monthlyBudgetMicros?: number;
  planningRetries?: number;
  planningBudgetWait?: { requiredMicros: number; checkAt: Date; reason?: 'budget' | 'capacity' };
  planningCheckpoint?: PlanningCheckpoint;
  designCostMicros?: number;
  createdAt: Date;
  updatedAt: Date;
  lastRunAt?: Date;
  nextRunAt?: Date;
  error?: string;
  publishing?: unknown;
};

type RunLean = {
  plainReason?: string;
  outcomeKind?: 'research_progress';
  quality?: import('@/lib/ai/research/contentQuality').ContentQuality;
  decisionNote?: string;
  _id: Types.ObjectId;
  jobId: Types.ObjectId;
  dryRun: boolean;
  status: JobRunStatus;
  attempt?: number;
  startedAt: Date;
  finishedAt?: Date;
  heartbeatAt?: Date;
  progress?: string[];
  progressState?: { stage: JobRunProgressStage; label: string; percent: number; updatedAt: Date };
  output?: JobRunOutput;
  editorRevision?: number;
  editHistory?: (Omit<NonNullable<JobRunView['editHistory']>[number], 'editedAt'> & { editedAt: Date })[];
  issues?: RecordIssue[];
  review?: { verdict: 'pass' | 'fail'; notes: string; model: string };
  costMicros?: number;
  researchProgress?: JobRunView['researchProgress'];
  modelPath?: ModelStep[];
  costUnknown?: boolean;
  error?: string;
};

function runView(r: RunLean, includeHistory = false): JobRunView {
  const terminal = r.status !== 'running';
  const fallbackLabel = r.status === 'needs_review' ? 'Ready for review' : r.status === 'completed' ? 'Complete' : r.status === 'failed' ? 'Stopped' : r.status === 'rejected' ? 'Rejected' : r.progress?.at(-1) ?? 'Starting';
  const progressState = r.progressState ?? { stage: terminal ? 'complete' : 'preparing', label: fallbackLabel, percent: terminal ? 100 : 5, updatedAt: r.finishedAt ?? r.startedAt };
  return {
    id: String(r._id),
    adminDraftLinks: r.decisionNote?.startsWith('Frugal Gambler admin: ') ? r.decisionNote.slice('Frugal Gambler admin: '.length).split(' ').filter(link => /^https:\/\/[^\s]+\/admin\/casinos\/\d+\/edit$/.test(link)) : [],
    dryRun: r.dryRun,
    status: r.status,
    attempt: r.attempt ?? 1,
    startedAt: r.startedAt.toISOString(),
    finishedAt: r.finishedAt?.toISOString() ?? null,
    heartbeatAt: r.heartbeatAt?.toISOString() ?? null,
    progress: r.progress ?? [],
    progressState: { ...progressState, updatedAt: progressState.updatedAt.toISOString() },
    output: r.output ?? null,
    editorRevision: r.editorRevision ?? 0,
    editHistory: includeHistory ? r.editHistory?.map(h => ({ revision: h.revision, output: h.output, review: h.review ?? null, issues: h.issues ?? [], quality: h.quality, editedAt: new Date(h.editedAt).toISOString() })) : undefined,
    quality: r.quality,
    outcomeKind: r.outcomeKind,
    issues: r.issues ?? [],
    review: r.review?.verdict ? r.review : null,
    costMicros: r.costMicros ?? 0,
    researchProgress: r.researchProgress,
    modelPath: Array.isArray(r.modelPath) ? r.modelPath : [],
    costUnknown: r.costUnknown === true,
    error: r.error ?? null,
    plainReason: r.plainReason ?? null,
  };
}

/** This month's run spending for many jobs at once (the list view). */
async function monthSpendByJob(ids: Types.ObjectId[]): Promise<Map<string, number>> {
  const now = new Date();
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const rows = await JobRun.aggregate<{ _id: Types.ObjectId; total: number }>([
    { $match: { jobId: { $in: ids }, createdAt: { $gte: start } } },
    { $group: { _id: '$jobId', total: { $sum: { $ifNull: ['$costMicros', 0] } } } },
  ]);
  return new Map(rows.map((row) => [String(row._id), row.total]));
}

async function toView(job: JobLean, company: { name: string; domain?: string | null; subreddit?: string }, canManage: boolean, runs: RunLean[], runSpendMicros?: number, focus?: {deliveryId?:string;opportunityId?:string}, includeHistory = false): Promise<JobView> {
  const parsed = jobDesignSchema.safeParse(job.design);
  const launch = launchProposal(company.domain, job, parsed.success ? parsed.data : null);
  if (launch) job = { ...job, ...launch };
  let design = launch?.design ?? (parsed.success ? parsed.data : null);
  let workAgreement = job.workAgreement;
  if (!launch && design?.skill === 'social_publish') {
    const source = publishingConfigSchema.safeParse(job.publishing).data?.source;
    if (source?.type === 'site' && source.publishedGames) {
      design = { ...design, instructions: refreshLaunchGuidance(design.instructions) };
      if (workAgreement) workAgreement = { ...workAgreement, standard: refreshLaunchGuidance(workAgreement.standard) };
    }
  }
  return {
    responsibilityId: job.responsibilityId ? String(job.responsibilityId) : undefined,
    workAgreement,
    ownerName: job.ownerName,
    assignedMemberId: job.assignedMemberId ? String(job.assignedMemberId) : undefined,
    teamRole: teamRoleFor(job),
    teamAdvice: job.teamAdvice?.items ?? [],
    teamLog: (job.teamLog ?? []).map((entry) => ({ ...entry, at: new Date(entry.at).toISOString() })),
    id: String(job._id),
    companyId: String(job.companyId),
    projectId: job.projectId ? String(job.projectId) : null,
    companyName: company.name,
    companySubreddit: company.subreddit ?? null,
    status: job.status,
    request: job.request,
    design,
    ...(!parsed.success && job.design ? { designIssues: parsed.error.issues.slice(0, 8).map(issue => issue.path.join('.') + ' — ' + issue.message) } : {}),
    answers: job.answers ?? {},
    completion: job.completion ?? null,
    submissionContact: job.submissionContact,
    ...(design?.skill === 'link_building' ? { linkBuilding: { submission: job.linkBuilding?.submission ?? 'manual', listings: job.linkBuilding?.listings ?? 'free_only', review: job.linkBuilding?.review ?? 'needed' } } : {}),
    level: job.level ?? null,
    spentThisMonthMicros: (runSpendMicros ?? (await monthSpendMicros(job._id))) + (job.createdAt >= new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 1)) ? job.designCostMicros ?? 0 : 0),
    deliveryLabel: design ? DELIVERY_LABEL[design.delivery.method] : null,
    deliveryRunnable: design ? deliveryRunnable(design) : false,
    createdAt: job.createdAt.toISOString(),
    updatedAt: job.updatedAt.toISOString(),
    lastRunAt: job.lastRunAt?.toISOString() ?? null,
    nextRunAt: job.nextRunAt?.toISOString() ?? null,
    ...(design?.schedule.kind === 'goal' ? { goalProgress: await readGoalProgress(job._id, design) } : {}),
    waitingForPlanBudget: job.status === 'designing' && !!job.planningBudgetWait && job.planningBudgetWait.reason !== 'capacity',
    ...(job.status === 'designing' && job.planningBudgetWait?.reason === 'capacity' ? { planRetryAt: job.planningBudgetWait.checkAt.toISOString() } : {}),
    error: job.error ?? null,
    runs: runs.map(r => runView(r, includeHistory)),
    canManage,
    // One job's extras failing to load must not take the whole Work list down with it.
    ...(design?.skill === 'link_building' ? { submittedSites: await submittedSites(job._id).catch(() => null) } : {}),
    opportunities: design?.skill === 'link_building' ? await listLinkOpportunities(job._id, focus?.opportunityId, runs).catch((error: unknown) => { console.error('[jobs] link opportunities unavailable', { jobId: String(job._id), error }); return []; }) : [],
    publishing: design?.skill === 'social_publish' || design?.skill === 'casino_discovery' || design?.skill === 'signature_outreach' ? await publishingView(job,focus?.deliveryId).catch((error: unknown) => { console.error('[jobs] publishing view unavailable', { jobId: String(job._id), error }); return null; }) : null,
  };
}

// ---------- Reading ----------

export async function listJobs(viewer: CompanyViewer, options: { includeClosed?: boolean; companyId?: string } = {}): Promise<JobView[]> {
  const companies = await listCompanyProfiles(viewer);
  const byCompany = new Map(companies.map((c) => [c.id, { name: c.name, domain: c.domain, subreddit: c.subreddit }]));
  const allowed = companies.map((c) => new Types.ObjectId(c.id)).filter((id) => !options.companyId || String(id) === options.companyId);
  const cutoff = new Date(Date.now() - 3 * 86_400_000);
  // Older jobs predate completedAt. Their completion event keeps later edits from
  // restarting the three-day display window; updatedAt is the final legacy fallback.
  const completedAt = { $ifNull: ['$completedAt', { $ifNull: [{ $max: { $map: {
    input: { $filter: { input: { $ifNull: ['$events', []] }, as: 'event', cond: { $in: ['$$event.action', ['dry_run_accepted', 'property_crawl_completed']] } } },
    as: 'event', in: '$$event.at',
  } } }, '$updatedAt'] }] };
  const jobs = await Job.find({ organizationId: viewer.organizationId, companyId: { $in: allowed }, ...(options.includeClosed ? {} : {
    $or: [{ status: { $in: OPEN } }, { status: 'done', $expr: { $gt: [completedAt, cutoff] } }],
  }) })
    .sort({ updatedAt: -1 })
    .limit(200)
    .lean<JobLean[]>();
  const ids = jobs.map((j) => j._id);
  // Only each job's five newest runs leave the database, and this month's spend for every job in one query:
  // an hourly job has thousands of runs, and this list is reloaded every few seconds.
  const [recent, spend, members] = await Promise.all([
    JobRun.aggregate<{ _id: Types.ObjectId; runs: RunLean[] }>([
      { $match: { jobId: { $in: ids } } },
      { $project: { editHistory: 0 } },
      { $group: { _id: '$jobId', runs: { $topN: { n: 5, sortBy: { createdAt: -1, _id: -1 }, output: '$$ROOT' } } } },
    ]),
    monthSpendByJob(ids),
    CompanyTeam.find({ organizationId: viewer.organizationId, companyId: { $in: allowed } }).select('companyId role displayName identityName specialists').lean(),
  ]);
  const names = await teammateNames(viewer.organizationId);
  for (const job of jobs) {
    const primary = members.find(m => String(m.companyId) === String(job.companyId) && m.role === teamRoleFor(job));
    const specialist = primary?.specialists?.find(m => String(m._id) === String(job.assignedMemberId));
    job.ownerName = specialist?.displayName || names[teamRoleFor(job)];
  }
  const byJob = new Map(recent.map((row) => [String(row._id), row.runs]));
  const canManage = isCompanyManager(viewer);
  const attention = await jobAttentionStates(viewer, jobs.map(j => ({ id: String(j._id), latestRunId: byJob.get(String(j._id))?.[0]?._id.toString() })));
  return Promise.all(jobs.map(async j => ({ ...await toView(j, byCompany.get(String(j.companyId)) ?? { name: 'Company' }, canManage, byJob.get(String(j._id)) ?? [], spend.get(String(j._id)) ?? 0), ...attention.get(String(j._id)) })));
}

export async function getJob(viewer: CompanyViewer, id: string, focusRunId?: string, focus?: {deliveryId?:string;opportunityId?:string}): Promise<JobView | null> {
  if (!Types.ObjectId.isValid(id)) return null;
  const job = await Job.findOne({ _id: new Types.ObjectId(id), organizationId: viewer.organizationId }).lean<JobLean>();
  if (!job) return null;
  const profile = await getCompanyProfile(viewer, String(job.companyId));
  if (!profile) return null;
  const runs = await JobRun.find({ jobId: job._id }).sort({ createdAt: -1, _id: -1 }).limit(20).select('-editHistory').lean<RunLean[]>();
  if (focusRunId && Types.ObjectId.isValid(focusRunId) && !runs.some(r=>String(r._id)===focusRunId)) {
    const focus=await JobRun.findOne({_id:new Types.ObjectId(focusRunId),jobId:job._id,organizationId:viewer.organizationId}).lean<RunLean>();
    if(focus)runs.push(focus);
  }
  const selected = runs.find(r => String(r._id) === focusRunId) ?? runs.find(r => r.status === 'needs_review' || r.status === 'running') ?? runs[0];
  if (selected && !selected.editHistory) {
    const history = await JobRun.findById(selected._id).select('editHistory').lean();
    selected.editHistory = history?.editHistory;
  }
  const primary = await CompanyTeam.findOne({ organizationId: viewer.organizationId, companyId: job.companyId, role: teamRoleFor(job) }).select('displayName identityName specialists').lean();
  const specialist = primary?.specialists?.find(m => String(m._id) === String(job.assignedMemberId));
  job.ownerName = specialist?.displayName || (await teammateNames(viewer.organizationId))[teamRoleFor(job)];
  const attention = await jobAttentionStates(viewer, [{ id, latestRunId: runs[0]?._id.toString() }]);
  return { ...await toView(job, { name: profile.name, domain: profile.domain, subreddit: profile.subreddit }, isCompanyManager(viewer), runs, undefined, focus, true), ...attention.get(id) };
}

// ---------- Designing ----------

export type CreateResult = { ok: true; job: JobView } | { ok: false; status: 400 | 403 | 404 | 409; error: string };

/** Creates a job from a request and designs it (Nucleas investigates, then designs or asks). */
export async function createJob(
  viewer: CompanyViewer,
  input: { sourceTurnId?: string; companyId: string; request: string; teamRole?: TeamRole; workAgreement?: import('@/lib/work/agreements').WorkAgreement; /** The person approved the work as they gave it (managers only). */ approve?: 'review' | 'automatic'; level?: CostLevel; signal?: AbortSignal; onProgress?: ProgressFn; background?: boolean; understanding?: ConfirmedUnderstanding }
): Promise<CreateResult> {
  const request = input.request.trim();
  // An agreement adds its standard and schedule to the person's own words.
  if (request.length < 10 || request.length > (input.workAgreement ? 9000 : 6000)) return { ok: false, status: 400, error: 'Describe the job in 10–6000 characters.' };
  const profile = await getCompanyProfile(viewer, input.companyId);
  if (!profile) return { ok: false, status: 404, error: 'Company not found.' };
  const level = input.level ?? (await readEngineSettings(String(viewer.organizationId))).defaultCostLevel;
  const doc = await Job.create({
    organizationId: viewer.organizationId,
    companyId: new Types.ObjectId(input.companyId),
    createdByUserId: new Types.ObjectId(viewer.userId),
    status: 'designing',
    sourceTurnId: input.sourceTurnId,
    ...(input.teamRole ? { teamRole: input.teamRole } : {}),
    ...(input.workAgreement ? { workAgreement: input.workAgreement } : {}),
    ...(input.workAgreement?.assignedMemberId ? { assignedMemberId: input.workAgreement.assignedMemberId } : {}),
    request,
    ...(input.understanding ? { understanding: input.understanding } : {}),
    ...(input.approve && isCompanyManager(viewer) ? { approvedUpFront: { userId: new Types.ObjectId(viewer.userId), at: new Date(), completion: input.approve } } : {}),
    level,
    events: [historyEvent(viewer, 'requested')],
  });
  // In the background the route hands runDesign to after(), so the response can return at once.
  if (!input.background) await runDesign(viewer, String(doc._id), { signal: input.signal, onProgress: input.onProgress });
  const view = await getJob(viewer, String(doc._id));
  return view ? { ok: true, job: view } : { ok: false, status: 404, error: 'Job not found.' };
}

/** Creates a reviewed first-party skill job without spending a model call redesigning known instructions. */
export async function createTemplateJob(
  viewer: CompanyViewer,
  input: { companyId: string; template: 'signature_outreach' | 'link_building' | 'seo_brief' | 'marketing_plan' | 'brand_voice'; config: unknown; level?: CostLevel }
): Promise<CreateResult> {
  if (!isCompanyManager(viewer)) return { ok: false, status: 403, error: 'Only managers and administrators can configure skills.' };
  const profile = await getCompanyProfile(viewer, input.companyId);
  if (!profile) return { ok: false, status: 404, error: 'Company not found.' };
  if (input.template === 'signature_outreach' && !/^(?:https?:\/\/)?(?:www\.)?tailnote\.io\/?$/i.test(profile.domain ?? '')) return { ok: false, status: 400, error: 'Select the Tailnote company for signature outreach.' };
  const parsed = input.template === 'signature_outreach' || input.template === 'brand_voice' ? marketingPlanConfigSchema.safeParse({ companyName: profile.name }) : input.template === 'link_building' ? linkBuildingConfigSchema.safeParse(input.config) : input.template === 'marketing_plan' ? marketingPlanConfigSchema.safeParse(input.config) : seoBriefConfigSchema.safeParse(input.config);
  if (!parsed.success) return { ok: false, status: 400, error: parsed.error.issues[0]?.message ?? 'Invalid skill settings.' };
  let submissionContact: SubmissionContact | undefined;
  if(input.template==='link_building') {
    const identity=await validateSubmissionContact(viewer.organizationId,new Types.ObjectId(input.companyId),'submissionContact' in parsed.data ? parsed.data.submissionContact : undefined);
    if(!identity.ok) return {ok:false,status:400,error:identity.error};
    submissionContact=identity.contact;
  }
  const projectId = 'projectId' in parsed.data ? parsed.data.projectId : null;
  const project = projectId ? await Project.findOne({ _id: projectId, clientId: new Types.ObjectId(input.companyId) }).select('name').lean<{ _id: Types.ObjectId; name: string }>() : null;
  if (projectId && !project) return { ok: false, status: 404, error: 'Project not found for this company.' };
  if (input.template === 'link_building' && project && !(await approvedMarketingPlan(viewer.organizationId, new Types.ObjectId(input.companyId))) && !(await approvedSeoBrief(viewer.organizationId, new Types.ObjectId(input.companyId), project._id))) {
    return { ok: false, status: 409, error: `Create and approve the Marketing Plan for ${profile.name} before configuring link building.` };
  }
  const existing = await Job.exists({
    organizationId: viewer.organizationId,
    companyId: new Types.ObjectId(input.companyId),
    ...(project ? { projectId: project._id } : {}),
    'design.skill': input.template,
    status: { $nin: ['rejected', 'archived', 'done'] },
  });
  if (existing) return { ok: false, status: 409, error: `${profile.name} already has an open ${input.template === 'signature_outreach' ? 'signature outreach job' : input.template === 'brand_voice' ? 'Voice job' : input.template === 'link_building' ? 'Link Building job' : input.template === 'marketing_plan' ? 'Marketing Plan job' : 'SEO brief job'}. Open it to review or archive it.` };
  // A voice is rarely regenerated and people edit it closely, so it defaults to a paid writer whatever the org default is.
  const level = input.level ?? (input.template === 'brand_voice' ? 'high' : (await readEngineSettings(String(viewer.organizationId))).defaultCostLevel);
  const design = input.template === 'signature_outreach' ? signatureOutreachDesign() : input.template === 'brand_voice' ? brandVoiceDesign(profile.name) : input.template === 'link_building'
    ? linkBuildingDesign(parsed.data as ReturnType<typeof linkBuildingConfigSchema.parse>)
    : input.template === 'marketing_plan'
      ? marketingPlanDesign(parsed.data as ReturnType<typeof marketingPlanConfigSchema.parse>)
      : seoBriefDesign({ ...(parsed.data as ReturnType<typeof seoBriefConfigSchema.parse>), projectName: project!.name });
  const doc = await Job.create({
    organizationId: viewer.organizationId,
    companyId: new Types.ObjectId(input.companyId),
    ...(project ? { projectId: project._id } : {}),
    createdByUserId: new Types.ObjectId(viewer.userId),
    status: 'proposed',
    request: input.template === 'signature_outreach' ? design.instructions : input.template === 'brand_voice' ? `Build the brand Voice for ${profile.name}.` : input.template === 'link_building' ? `Find the best free, self-service link-building opportunities for ${project!.name}.` : input.template === 'marketing_plan' ? `Create a complete Marketing Plan for ${profile.name}.` : `Create an SEO brief for ${project!.name}.`,
    design,
    level,
    designCostMicros: 0,
    events: [historyEvent(viewer, 'skill_configured', input.template)],
    ...(submissionContact ? { submissionContact } : {}),
  });
  const view = await getJob(viewer, String(doc._id));
  return view ? { ok: true, job: view } : { ok: false, status: 404, error: 'Job not found.' };
}

/** Appends to the responsibility's live exchange, in order, without ever failing the work. Keeps the latest 80 entries. */
export function teamLogWriter(jobId: Types.ObjectId): (event: TeamEvent) => void {
  let queue: Promise<unknown> = Promise.resolve();
  return (event) => {
    const entry = { ...event, text: event.text.slice(0, 2300), facts: event.facts?.slice(0, 8), sources: event.sources?.slice(0, 8), at: new Date() };
    queue = queue.then(() => Job.updateOne({ _id: jobId }, { $push: { teamLog: { $each: [entry], $slice: -80 } } })).catch((error) => console.error('[team] could not record the exchange', error));
  };
}

/** Designs (or redesigns with the person's answers) a job that is in 'designing'. */
/** One plan. Jobs have no per-job cap; only the organization's monthly budget stops them. */
export async function runDesign(...args: Parameters<typeof runDesignUncapped>): ReturnType<typeof runDesignUncapped> {
  try {
    await withWorkBudget(args[1], 'plan', () => workTrace.run({workId:args[1]}, () => runDesignUncapped(...args)));
    await startApprovedPlan(args[1]);
  }
  catch (error) {
    if (!(error instanceof WorkBudgetUnavailable)) throw error;
    if (!error.retryLater) await Job.updateOne({ _id: args[1], status: 'designing' }, { $set: { status: 'failed', error: error.message } });
  }
}

/**
 * Work approved when it was given starts as soon as its plan is ready. A plan that needs an answer, or that
 * would deliver outside Nucleas, still waits for the person: they have not seen that part yet.
 */
async function startApprovedPlan(jobId: string): Promise<void> {
  const job = await Job.findOne({ _id: jobId, status: 'proposed', approvedUpFront: { $exists: true } }).select('organizationId approvedUpFront design').lean();
  if (!job?.approvedUpFront) return;
  const design = jobDesignSchema.safeParse(job.design);
  if (!design.success || !RUNNABLE_DELIVERY.includes(design.data.delivery.method)) return;
  const approver = await loadCompanyViewer(String(job.approvedUpFront.userId));
  if (!approver || String(approver.organizationId) !== String(job.organizationId)) return;
  const approved = await approveJob(approver, jobId, { completion: job.approvedUpFront.completion });
  if (!approved.ok) { console.error('[jobs] the approved plan did not start', { jobId, error: approved.error }); return; }
  if (approved.dryRunId) await executeJobRun(approved.dryRunId);
}

async function runDesignUncapped(viewer: CompanyViewer, jobId: string, options: { signal?: AbortSignal; onProgress?: ProgressFn } = {}): Promise<void> {
  const job = await Job.findOne({ _id: jobId, organizationId: viewer.organizationId, status: 'designing' }).select('+planningCheckpoint').lean<JobLean>();
  if (!job || job.planningBudgetWait) return;
  let referenceMaterial = '';
  try { referenceMaterial = await (await import('@/lib/work/resources')).workResourceContext(viewer, String(job.companyId), job.workAgreement); }
  catch (error) { await Job.updateOne({ _id: job._id }, { $set: { status: 'failed', error: error instanceof Error ? error.message : 'Could not read reference files.' } }); return; }
  const previous = jobDesignSchema.safeParse(job.design);
  options.onProgress?.('Checking whether a teammate should weigh in');
  let adviceCost = 0;
  const owner = teamRoleFor(job);
  const note = teamLogWriter(job._id);
  note({ kind: 'progress', from: owner, text: `${TEAM[owner].name} has this and is starting on the plan.` });
  const advice = await teamAdviceForJob(job, viewer, { signal: options.signal, onEvent: note, onCost: (micros) => { adviceCost += micros; }, save: (teamAdvice) => Job.updateOne({ _id: job._id }, { $set: { teamAdvice } }) });
  if (adviceCost) await Job.updateOne({ _id: job._id }, { $inc: { designCostMicros: adviceCost } });
  note({ kind: 'progress', from: owner, text: `${TEAM[owner].name} is writing the plan from the request, the company context${advice.length ? ` and what ${advice.map((item) => TEAM[item.member].name).join(' and ')} advised` : ''}.` });
  const result = await designJob(viewer, {
    ...(reliabilityEnabled('PLANNING', String(job.companyId)) ? {
      checkpoint: job.planningCheckpoint,
      saveCheckpoint: async (value: PlanningCheckpoint) => {
        await Job.updateOne({ _id: job._id, status: 'designing', organizationId: job.organizationId, companyId: job.companyId },
          { $set: { planningCheckpoint: value } });
      },
    } : {}),
    companyId: String(job.companyId),
    request: [job.request, referenceMaterial, await companyTeamContext(job), renderAdvice(advice)].filter(Boolean).join('\n\n'),
    understanding: job.understanding,
    level: job.level ?? 'low',
    answers: job.answers,
    previous: previous.success ? { design: previous.data, questions: previous.data.questions } : undefined,
    signal: options.signal,
    onProgress: (text) => { note({ kind: 'progress', from: owner, text }); options.onProgress?.(text); },
  });
  note({ kind: 'progress', from: owner, text: result.ok ? `${TEAM[owner].name} finished the plan.${job.approvedUpFront ? '' : ' It is waiting for you.'}` : `${TEAM[owner].name} could not finish the plan: ${result.error}` });
  // A plan already in flight still costs money, but must never revive deleted work.
  await Job.updateOne({ _id: job._id }, { $inc: { designCostMicros: result.costMicros } });
  if (!result.ok) {
    const refusal = /^AI budget cannot reserve \$(\d+\.\d{2}):/.exec(result.error);
    if (refusal) {
      const requiredMicros = Math.round(Number(refusal[1]) * 1e6);
      await Job.updateOne({ _id: job._id, status: 'designing' }, {
        $set: { planningBudgetWait: { requiredMicros, checkAt: new Date(Date.now() + 10 * 60_000) }, error: null },
        $push: { events: historyEvent(null, 'design_waiting_budget', result.error) },
      });
      return;
    }
    // Only bounded retries for a temporary service outage. A schema or permission
    // failure must not wake the same request indefinitely.
    const retries = job.planningRetries ?? 0;
    const retryAt = reliabilityEnabled('PLANNING', String(job.companyId)) &&
      ['capacity', 'credits', 'deadline'].includes(decisionBlocker(result.error))
      ? retryReviewAt({kind:'once'}, retries) : null;
    if (retryAt) {
      await Job.updateOne({ _id: job._id, status: 'designing', planningBudgetWait: { $exists:false } }, {
        $set: { planningRetries: retries + 1, planningBudgetWait: { requiredMicros:0, checkAt:retryAt, reason:'capacity' }, error:null },
        $push: { events: historyEvent(null, 'design_waiting_provider', 'Request saved. A provider is temporarily unavailable.') },
      });
      return;
    }
    await Job.updateOne({ _id: job._id, status: 'designing' }, { $set: { status: 'failed', error: result.error }, $push: { events: historyEvent(null, 'design_failed', result.error) } });
    return;
  }
  if (job.workAgreement) {
    const { constrainDesign, workAgreementSchema } = await import('@/lib/work/agreements');
    const agreement = workAgreementSchema.safeParse(job.workAgreement);
    if (agreement.success) result.design = constrainDesign(result.design, agreement.data, { responsibility: Boolean(job.responsibilityId) });
  }
  const finalDesign = jobDesignSchema.safeParse(result.design);
  if (!finalDesign.success) {
    const reason = finalDesign.error.issues.map(issue => issue.path.join('.') + ' (' + issue.message + ')').join('; ').slice(0, 450);
    await Job.updateOne({ _id: job._id, status: 'designing' }, { $set: { status: 'failed', error: 'The final approach needs revision: ' + reason }, $push: { events: historyEvent(null, 'design_failed', reason) } });
    return;
  }
  const status: JobStatus = finalDesign.data.questions.length ? 'needs_answers' : 'proposed';
  await Job.updateOne(
    { _id: job._id, status: 'designing' },
    {
      $set: { status, design: finalDesign.data, error: null },
      $unset: { planningCheckpoint: '', planningRetries: '' },
      $push: { events: historyEvent(null, status === 'needs_answers' ? 'questions_asked' : 'designed') },
    }
  );
}

// A compare-and-swap claim keeps overlapping cron ticks from waking the same plan.
export async function resumeBudgetWaitingPlan(now = new Date()) {
  const waiting = await Job.findOneAndUpdate({ status: 'designing', 'planningBudgetWait.checkAt': { $lte: now } },
    { $set: { 'planningBudgetWait.checkAt': new Date(now.getTime() + 10 * 60_000) } },
    { sort: { 'planningBudgetWait.checkAt': 1 }, new: true }).lean<JobLean>();
  if (!waiting?.planningBudgetWait) return;
  const claim = { _id: waiting._id, status: 'designing', 'planningBudgetWait.checkAt': waiting.planningBudgetWait.checkAt };
  const viewer = await loadCompanyViewer(String(waiting.createdByUserId));
  if (!viewer || String(viewer.organizationId) !== String(waiting.organizationId) || !await getCompanyProfile(viewer, String(waiting.companyId))) {
    await Job.updateOne(claim, { $set: { status: 'failed', error: 'Company access changed while planning was waiting.' }, $unset: { planningBudgetWait: '' } });
    return;
  }
  if (waiting.planningBudgetWait.reason === 'capacity') {
    if (!reliabilityEnabled('PLANNING', String(waiting.companyId))) {
      await Job.updateOne(claim, { $set: { status: 'failed', error: 'Automatic planning retries are off. Your request is saved.' }, $unset: { planningBudgetWait: '' } });
      return;
    }
  } else {
    const repo = await resolveCompanyRepository(viewer, String(waiting.companyId));
    const project = repo?.projectId ?? assistantLedgerProjectId(String(waiting.organizationId));
    const scopes = await AiBudget.find({ organizationId: String(waiting.organizationId), period: now.toISOString().slice(0, 7),
      scopeKey: { $in: ['organization', 'project:' + String(project)] } }).select('limitMicros spentMicros reservedMicros').lean();
    if (scopes.some(b => b.limitMicros - b.spentMicros - b.reservedMicros < waiting.planningBudgetWait!.requiredMicros)) return;
  }
  const resumed = await Job.updateOne(claim, { $unset: { planningBudgetWait: '' }, $push: { events: historyEvent(null, 'design_resumed') } });
  if (resumed.modifiedCount) await runDesign(viewer, String(waiting._id));
}

// ---------- Decisions ----------

export type ActionResult = { ok: true; job: JobView } | { ok: false; status: 400 | 403 | 404 | 409; error: string };

async function managed(viewer: CompanyViewer, id: string, options: { anyMember?: boolean } = {}): Promise<{ ok: true; job: JobLean } | { ok: false; status: 403 | 404; error: string }> {
  if (!options.anyMember && !isCompanyManager(viewer)) return { ok: false, status: 403, error: 'Only managers and administrators can decide on jobs.' };
  if (!Types.ObjectId.isValid(id)) return { ok: false, status: 404, error: 'Job not found.' };
  const job = await Job.findOne({ _id: new Types.ObjectId(id), organizationId: viewer.organizationId }).lean<JobLean>();
  if (!job || !(await getCompanyProfile(viewer, String(job.companyId)))) return { ok: false, status: 404, error: 'Job not found.' };
  return { ok: true, job };
}

async function done(viewer: CompanyViewer, id: string, runId?: string): Promise<ActionResult> {
  const view = await getJob(viewer, id, runId);
  return view ? { ok: true, job: view } : { ok: false, status: 404, error: 'Job not found.' };
}

async function closedTargetBudget(viewer: CompanyViewer, id: string): Promise<ActionResult | null> {
  return await WorkBudget.exists({ jobId: id, organizationId: viewer.organizationId, closedAt: { $exists: true } })
    ? { ok: false, status: 409, error: 'This target’s allowance has been closed. Open its ongoing responsibility and reopen the target to prepare another attempt.' }
    : null;
}

/** Moves a job only from the expected states, so double clicks and races do nothing. */
async function transition(viewer: CompanyViewer, job: JobLean, from: JobStatus[], set: Record<string, unknown>, action: string, note?: string): Promise<ActionResult> {
  const updated = await Job.findOneAndUpdate({ _id: job._id, status: { $in: from } }, { $set: set, $push: { events: historyEvent(viewer, action, note) } }, { new: true });
  if (!updated) return { ok: false, status: 409, error: `This job is ${job.status.replace('_', ' ')}; it cannot be ${action.replace('_', ' ')} now.` };
  return done(viewer, String(job._id));
}

export async function retryDesign(viewer: CompanyViewer, id: string): Promise<ActionResult> {
  const found = await managed(viewer, id);
  if (!found.ok) return found;
  const missingProposal = found.job.status === 'proposed' && !jobDesignSchema.safeParse(found.job.design).success;
  if ((found.job.status !== 'failed' && !missingProposal) || await JobRun.exists({ jobId: found.job._id })) {
    return { ok: false, status: 409, error: 'Only a blocked planning step can be retried here.' };
  }
  const closed = await closedTargetBudget(viewer, id);
  if (closed) return closed;
  return transition(viewer, found.job, [found.job.status], { status: 'designing', error: null, planningRetries: 0 }, 'design_retried');
}

/** Answers the designer's questions; the job is redesigned with them (in the background). */
export async function answerQuestions(viewer: CompanyViewer, id: string, answers: Record<string, { option?: string; text?: string }>): Promise<ActionResult> {
  const found = await managed(viewer, id, { anyMember: true });
  if (!found.ok) return found;
  const clean = Object.fromEntries(
    Object.entries(answers)
      .filter(([k]) => /^[a-z][a-z0-9_]{0,39}$/.test(k))
      .map(([k, v]) => [k, { ...(typeof v.option === 'string' ? { option: v.option.slice(0, 40) } : {}), ...(typeof v.text === 'string' && v.text.trim() ? { text: v.text.trim().slice(0, 1000) } : {}) }])
  );
  if (!Object.keys(clean).length) return { ok: false, status: 400, error: 'Answer at least one question.' };
  // The caller redesigns with runDesign (in after(), from the route).
  return transition(viewer, found.job, ['needs_answers'], { status: 'designing', answers: { ...(found.job.answers ?? {}), ...clean } }, 'answered');
}

/** Approves the design: fixes review vs automatic, then starts a dry run. */
export async function approveJob(viewer: CompanyViewer, id: string, input: { completion: 'review' | 'automatic' }): Promise<ActionResult & { dryRunId?: string }> {
  const found = await managed(viewer, id);
  if (!found.ok) return found;
  const profile = await getCompanyProfile(viewer, String(found.job.companyId));
  const launch = launchProposal(profile?.domain, found.job, jobDesignSchema.safeParse(found.job.design).data ?? null);
  const closed = await closedTargetBudget(viewer, id);
  if (closed) return closed;
  if (input.completion !== 'review' && input.completion !== 'automatic') return { ok: false, status: 400, error: 'Choose review or automatic completion.' };
  const parsedDesign = jobDesignSchema.safeParse(found.job.design);
  const manual = parsedDesign.success && manualArtifact(parsedDesign.data.skill);
  const completion = manual ? 'review' : input.completion;
  // Keep the approval and its dry run together. Driver-managed transaction retries are safe: an
  // interrupted create cannot leave a testing job without a run or create a second committed run.
  const runId = new Types.ObjectId();
  const startedAt = new Date();
  const approved = await aiTransaction(async (session) => {
    const changed = await Job.updateOne(
      { _id: found.job._id, organizationId: viewer.organizationId, status: 'proposed' },
      { $unset: { approvedUpFront: 1 }, $set: { status: 'testing', completion, ...launch, ...(manual ? { design: { ...parsedDesign.data, schedule: { kind: 'once' }, recommendedCompletion: 'review' }, nextRunAt: null } : {}) }, $push: { events: historyEvent(viewer, 'approved', completion) } },
      { session }
    );
    if (!changed.modifiedCount) return false;
    await JobRun.create([{ _id: runId, organizationId: found.job.organizationId, jobId: found.job._id, companyId: found.job.companyId, dryRun: true, status: 'running', startedAt, ...initialRunLease(undefined, startedAt), progress: ['Starting the dry run'], progressState: { stage: 'preparing', label: 'Preparing the dry run', percent: 5, updatedAt: startedAt } }], { session });
    return true;
  });
  if (!approved) return { ok: false, status: 409, error: 'This job has already changed. Refresh to see its current status.' };
  // Return the view after the run exists. Returning the transition's earlier view leaves the
  // client without the running dry run and allows a stale "awaiting approval" list response to
  // win the UI race immediately after approval.
  const refreshed = await done(viewer, id);
  return refreshed.ok ? { ...refreshed, dryRunId: String(runId) } : refreshed;
}

export function rejectJob(viewer: CompanyViewer, id: string, note?: string): Promise<ActionResult> {
  return managed(viewer, id).then((f) => (f.ok ? transition(viewer, f.job, ['needs_answers', 'proposed', 'testing', 'ready', 'failed'], { status: 'rejected' }, 'rejected', note) : f));
}

/** Starts a real run (ready or active jobs whose delivery can run today). */
export async function runNow(viewer: CompanyViewer, id: string): Promise<ActionResult & { runId?: string }> {
  const found = await managed(viewer, id);
  if (!found.ok) return found;
  const closed = await closedTargetBudget(viewer, id);
  if (closed) return closed;
  const design = jobDesignSchema.safeParse(found.job.design);
  if (!design.success) return { ok: false, status: 409, error: 'This job has no design yet.' };
  if (!['ready', 'active'].includes(found.job.status)) return { ok: false, status: 409, error: 'Approve the job and its dry run first.' };
  if (!deliveryRunnable(design.data)) {
    return { ok: false, status: 409, error: `${DELIVERY_LABEL[design.data.delivery.method]} needs its one-time setup first: ${design.data.delivery.setupSteps.join('; ') || 'see the design'}.` };
  }
  const runId = new Types.ObjectId();
  const startedAt = new Date();
  const claimed = await aiTransaction(async session => {
    if (await JobRun.exists({ jobId: found.job._id, status: 'running' }).session(session)) return false;
    const claim = await Job.updateOne({ _id: found.job._id, status: { $in: ['ready', 'active'] } },
      { $set: { lastRunAt: startedAt }, $push: { events: historyEvent(viewer, 'run_started') } }, { session });
    if (!claim.modifiedCount) return false;
    await JobRun.create([{ _id: runId, organizationId: found.job.organizationId, jobId: found.job._id, companyId: found.job.companyId,
      dryRun: false, trigger: 'manual', status: 'running', startedAt, ...initialRunLease(undefined, startedAt),
      progress: ['Starting'], progressState: { stage: 'preparing', label: 'Preparing the run', percent: 5, updatedAt: startedAt },
    }], { session });
    return true;
  });
  if (!claimed) return { ok: false, status: 409, error: 'Work has already started or is no longer active.' };
  const view = await done(viewer, id);
  return view.ok ? { ...view, runId: String(runId) } : view;
}

/** Accepts or rejects a run that is waiting for review. Accepting the dry run readies the job. */
export async function decideRun(viewer: CompanyViewer, jobId: string, runId: string, decision: 'accept' | 'reject', note?: string, expectedRevision?: number): Promise<ActionResult> {
  const found = await managed(viewer, jobId);
  if (!found.ok) return found;
  if (!Types.ObjectId.isValid(runId)) return { ok: false, status: 404, error: 'Run not found.' };
  if (decision === 'accept' && jobDesignSchema.safeParse(found.job.design).data?.skill === 'casino_discovery') {
    const pending = await JobRun.findOne({ _id: runId, jobId: found.job._id, status: { $in: ['completed', 'needs_review'] } }).lean<RunLean>();
    if (!pending?.output) return { ok: false, status: 409, error: 'No accepted or reviewable discovery results found.' };
    try {
      const links = await importCasinoDrafts(found.job, pending._id, pending.output);
      note = `Frugal Gambler admin: ${links.join(' ')}`;
      if (pending.status === 'completed') {
        await JobRun.updateOne({ _id: pending._id }, { $set: { decisionNote: note } });
        return done(viewer, jobId, runId);
      }
    } catch (error) { return { ok: false, status: 409, error: error instanceof Error ? error.message : 'Admin import failed. Retry this result.' }; }
  }
  // Validate before completing a run so malformed profiles remain reviewable.
  if (decision === 'accept' && jobDesignSchema.safeParse(found.job.design).data?.skill === 'brand_voice') {
    const pending = await JobRun.findOne({ _id: runId, jobId: found.job._id, status: 'needs_review' }).lean<RunLean>();
    try { generatedVoice(pending?.output as JobRunOutput, 'Brand'); }
    catch { return { ok: false, status: 400, error: 'This result is not a valid brand profile. Reject it and retry with more writing samples.' }; }
  }
  const run = await JobRun.findOneAndUpdate(
    { _id: new Types.ObjectId(runId), jobId: found.job._id, status: 'needs_review', ...resultRevisionMatch(expectedRevision ?? 0) },
    { $set: { status: decision === 'accept' ? 'completed' : 'rejected', decidedByUserId: new Types.ObjectId(viewer.userId), ...(note ? { decisionNote: note.slice(0, 500) } : {}) } },
    { new: true }
  ).lean<RunLean>();
  if (!run) return { ok: false, status: 409, error: 'This result changed or is no longer waiting for review. Refresh and review its current version.' };
  await bulkDecideRunOpportunities(run._id, decision, viewer, note);
  const design = jobDesignSchema.safeParse(found.job.design);
  if (decision === 'accept' && design.success && design.data.skill === 'brand_voice' && run.output) {
    const profile = await getCompanyProfile(viewer, String(found.job.companyId));
    if (profile) await saveGeneratedVoice({ organizationId: found.job.organizationId, companyId: found.job.companyId, userId: viewer.userId, name: profile.name, output: run.output });
  }
  if (decision === 'accept' && design.success && design.data.skill === 'seo_brief' && found.job.projectId && run.output) {
    await saveGeneratedSeoBrief({ organizationId: found.job.organizationId, companyId: found.job.companyId, projectId: found.job.projectId, userId: viewer.userId, output: run.output });
  }
  if (decision === 'accept' && design.success && design.data.skill === 'marketing_plan' && run.output) {
    const profile = await getCompanyProfile(viewer, String(found.job.companyId));
    if (profile) await saveGeneratedMarketingPlan({ organizationId: found.job.organizationId, companyId: found.job.companyId, userId: viewer.userId, companyName: profile.name, output: run.output });
  }
  const acceptedArtifact = decision === 'accept' && design.success && manualArtifact(design.data.skill);
  const newest = acceptedArtifact ? await JobRun.findOne({ jobId: found.job._id }).sort({ createdAt: -1, _id: -1 }).select('_id').lean() : null;
  if (acceptedArtifact && String(newest?._id) === String(run._id)) {
    // Saving a one-off artifact completes generation; approving the saved artifact is the next distinct decision.
    await Job.updateOne({ _id: found.job._id, status: { $in: ['proposed', 'testing', 'ready', 'active', 'failed'] } }, {
      $set: { status: 'done', completedAt: new Date() }, $unset: { nextRunAt: '', error: '' },
      $push: { events: historyEvent(viewer, 'run_accepted', note) },
    });
  } else if (run.dryRun) {
    // The sample was right: the job is ready. A one-off job whose results stay in Nucleas is done.
    const once = design.success && design.data.schedule.kind === 'once';
    const deliverable = design.success && deliveryRunnable(design.data);
    const next: JobStatus = decision === 'reject' ? 'proposed' : once && deliverable ? 'done' : 'ready';
    const rotation = publishingConfigSchema.safeParse(found.job.publishing);
    const firstRotation = rotation.success && rotation.data.source.type === 'site' && Boolean(rotation.data.source.rotation);
    const activateLaunch = decision === 'accept' && rotation.success && rotation.data.source.type === 'site' && rotation.data.source.publishedGames;
    const nextRunAt = decision === 'accept' && design.success && deliverable ? (firstRotation ? new Date() : nextScheduledAt(design.data.schedule, new Date())) : null;
    await Job.updateOne(
      { _id: found.job._id, status: 'testing' },
      {
        $set: { status: next, ...(activateLaunch ? { 'publishing.baselineAt': new Date() } : {}), ...(next === 'done' ? { completedAt: new Date() } : {}), ...(nextRunAt ? { nextRunAt } : {}) },
        ...(!nextRunAt ? { $unset: { nextRunAt: '' } } : {}),
        $push: { events: historyEvent(viewer, decision === 'accept' ? 'dry_run_accepted' : 'dry_run_rejected', note) },
      }
    );
    // Switching a publishing job on records what already exists, so only later items are posted.
    // If the source cannot be read now, the first hourly run records it instead.
    if (!activateLaunch && decision === 'accept' && design.success && design.data.skill === 'social_publish') {
      await takeBaseline(found.job).catch((error: unknown) => console.error('[jobs/publishing] baseline failed', error instanceof Error ? error.message : 'unknown'));
    }
  } else {
    await Job.updateOne({ _id: found.job._id }, { $push: { events: historyEvent(viewer, decision === 'accept' ? 'run_accepted' : 'run_rejected', note) } });
  }
  return done(viewer, jobId, runId);
}

/** Renames a job (the name shown in lists and on its card). It changes nothing about what the job does. */
export async function renameJob(viewer: CompanyViewer, id: string, title: unknown): Promise<ActionResult> {
  const found = await managed(viewer, id);
  if (!found.ok) return found;
  const name = typeof title === 'string' ? title.replace(/\s+/g, ' ').trim() : '';
  if (name.length < 3 || name.length > 120) return { ok: false, status: 400, error: 'Give the job a name of 3 to 120 characters.' };
  if (!found.job.design) return { ok: false, status: 409, error: 'This job has no design yet, so it has no name to change.' };
  await Job.updateOne({ _id: found.job._id, organizationId: viewer.organizationId }, { $set: { 'design.title': name }, $push: { events: historyEvent(viewer, 'renamed', name) } });
  return done(viewer, id);
}

export async function setJobSchedule(viewer: CompanyViewer, id: string, input: unknown): Promise<ActionResult> {
  const found = await managed(viewer,id); if (!found.ok) return found;
  const parsed = jobScheduleSchema.safeParse(input), design = jobDesignSchema.safeParse(found.job.design);
  if (!parsed.success || !design.success) return { ok:false,status:400,error:parsed.success?'This work has no valid design.':parsed.error.issues.map(i=>i.message).join(' ') };
  if (manualArtifact(design.data.skill) || design.data.skill === 'social_publish') return { ok:false,status:409,error:'This work uses its own one-time or publishing schedule.' };
  if (['archived','rejected','designing','testing'].includes(found.job.status)) return {ok:false,status:409,error:'Finish setup before changing the schedule.'};
  const nextRunAt = nextScheduledAt(parsed.data,new Date());
  const saved = await Job.updateOne({_id:found.job._id,organizationId:viewer.organizationId,updatedAt:found.job.updatedAt},{$set:{'design.schedule':parsed.data,...(found.job.status==='done'&&parsed.data.kind!=='once'?{status:'active'}:{}),...(parsed.data.kind==='goal'?{'design.recordsPerRun':1}:{}),nextRunAt},$push:{events:historyEvent(viewer,'schedule_updated',parsed.data.kind==='goal'?`Goal: ${parsed.data.goal!.quantity} per ${parsed.data.goal!.period}.`:'Fixed schedule updated.')}});
  return saved.modifiedCount ? done(viewer,id) : {ok:false,status:409,error:'Work changed. Refresh and try again.'};
}

/** Research cost scope and submission authorization are separate from result approval. */
export async function setLinkBuildingSettings(viewer: CompanyViewer, id: string, input: unknown): Promise<ActionResult> {
  const found = await managed(viewer, id);
  if (!found.ok) return found;
  if ((found.job.design as { skill?: string })?.skill !== 'link_building') return { ok: false, status: 400, error: 'These settings apply to link building only.' };
  if (!input || typeof input !== 'object' || Array.isArray(input)) return { ok: false, status: 400, error: 'Choose valid link-building settings.' };
  const raw = input as Partial<LinkBuildingSettings> & {submissionContact?:unknown};
  if (raw.submission !== undefined && !['manual', 'automatic'].includes(raw.submission) || raw.listings !== undefined && !['free_only', 'include_paid'].includes(raw.listings) || raw.review !== undefined && !['needed', 'before_submit'].includes(raw.review) || raw.submission === undefined && raw.listings === undefined && raw.review === undefined && raw.submissionContact === undefined) return { ok: false, status: 400, error: 'Choose valid submission settings.' };
  let submissionContact:SubmissionContact|undefined;
  if(raw.submissionContact!==undefined) {
    const identity=await validateSubmissionContact(viewer.organizationId,found.job.companyId,raw.submissionContact);
    if(!identity.ok) return {ok:false,status:400,error:identity.error};
    submissionContact=identity.contact;
  }
  const current = found.job.linkBuilding ?? DEFAULT_LINK_SETTINGS;
  const next = { submission: raw.submission ?? current.submission, listings: raw.listings ?? current.listings, review: raw.review ?? current.review ?? 'needed' };
  const enabledAt = next.submission === 'automatic' ? found.job.linkBuilding?.enabledAt ?? new Date() : undefined;
  const saved = await Job.updateOne({ _id: found.job._id, updatedAt: found.job.updatedAt }, {
    $set: { linkBuilding: { submission: next.submission, listings: next.listings, review: next.review, ...(enabledAt ? { enabledAt } : {}) },...(submissionContact?{submissionContact}:{}) },
    $push: { events: historyEvent(viewer, 'link_building_settings', `Submission: ${next.submission}; listings: ${next.listings}; human review: ${next.review === 'before_submit' ? 'before each send' : 'only when needed'}.${submissionContact?` Submission email: ${submissionContact.email}.`:''} Payments remain manual.`) },
  });
  if (!saved.modifiedCount) return { ok: false, status: 409, error: 'This responsibility changed. Refresh and try again.' };
  return done(viewer, id);
}

/** Whether finished runs wait for a person or count on their own once every check passes. Applies to later runs. */
export async function setJobCompletion(viewer: CompanyViewer, id: string, completion: unknown): Promise<ActionResult> {
  const found = await managed(viewer, id);
  if (!found.ok) return found;
  if (completion !== 'review' && completion !== 'automatic') return { ok: false, status: 400, error: 'Choose review or automatic.' };
  const skill = (found.job.design as { skill?: JobDesign['skill'] } | undefined)?.skill;
  if (manualArtifact(skill) || skill === 'social_publish') return { ok: false, status: 409, error: 'This job sets how results finish elsewhere.' };
  if (!['ready', 'active', 'paused'].includes(found.job.status)) return { ok: false, status: 409, error: 'Approve the job first.' };
  await Job.updateOne({ _id: found.job._id, organizationId: viewer.organizationId }, { $set: { completion }, $push: { events: historyEvent(viewer, 'completion', completion) } });
  return done(viewer, id);
}

/** Editing the brief invalidates approval, but never rewrites historical results. */
export async function editResponsibility(viewer: CompanyViewer, id: string, input: { title?: unknown; instructions?: unknown; schedule?: unknown }): Promise<ActionResult> {
  const found = await managed(viewer, id);
  if (!found.ok) return found;
  const parsed = jobDesignSchema.safeParse(found.job.design);
  if (!parsed.success) return { ok: false, status: 409, error: 'Wait for the first plan before editing this responsibility.' };
  if (parsed.data.skill === 'social_publish' || parsed.data.skill === 'property_overview') return { ok: false, status: 409, error: 'Use this responsibility’s source and publishing settings to edit its configuration.' };
  const changed = jobDesignSchema.safeParse({ ...parsed.data, title: input.title, instructions: input.instructions, schedule: manualArtifact(parsed.data.skill) || found.job.responsibilityId ? { kind: 'once' } : input.schedule ?? parsed.data.schedule });
  if (!changed.success) return { ok: false, status: 400, error: changed.error.issues[0].message };
  if (input.schedule !== undefined && changed.data.schedule.kind !== 'once') {
    const schedule = changed.data.schedule;
    if (schedule.time && !/^([01]\d|2[0-3]):[0-5]\d$/.test(schedule.time)) return { ok: false, status: 400, error: 'Choose a valid local time.' };
    if (schedule.kind === 'weekly' && !schedule.weekdays?.length && schedule.weekday === undefined) return { ok: false, status: 400, error: 'Choose at least one weekday.' };
    try { if (!schedule.timezone) throw Error(); new Intl.DateTimeFormat('en', { timeZone: schedule.timezone }); }
    catch { return { ok: false, status: 400, error: 'Choose a valid timezone.' }; }
  }

  const result = await aiTransaction(async session => {
    const current = await Job.findOne({ _id: found.job._id, organizationId: viewer.organizationId }).session(session).lean();
    if (!current || !['proposed', 'ready', 'active', 'paused', 'done', 'failed'].includes(current.status)) return false;
    const pending = await JobRun.exists({ jobId: current._id, status: { $in: ['running', 'needs_review'] } }).session(session);
    if (pending) return false;
    const update = await Job.updateOne({ _id: current._id, updatedAt: found.job.updatedAt }, {
      $set: { design: changed.data, status: 'proposed', ...(current.workAgreement && !current.responsibilityId ? { 'workAgreement.schedule': changed.data.schedule, 'workAgreement.mode': changed.data.schedule.kind === 'once' ? 'once' : 'repeating' } : {}) },
      $unset: { nextRunAt: '', completion: '', completedAt: '', error: '', teamAdvice: '' },
      $push: { events: historyEvent(viewer, 'responsibility_edited', 'Brief edited. New approval and dry run required; historical results retained.') },
    }, { session });
    return update.modifiedCount === 1;
  });
  return result ? done(viewer, id) : { ok: false, status: 409, error: 'Finish reviewing or running work first, then refresh and edit. The brief was not changed.' };
}

export function pauseJob(viewer: CompanyViewer, id: string): Promise<ActionResult> {
  return managed(viewer, id).then(async (f) => {
    if (!f.ok) return f;
    const result = await transition(viewer, f.job, ['active', 'ready'], { status: 'paused' }, 'paused');
    if (result.ok) {
      await Promise.all([
        Job.updateOne({ _id: f.job._id }, { $unset: { nextRunAt: '' } }),
        cancelPropertyOverviewForJob(f.job._id, 'Cancelled because the job was paused.'),
      ]);
    }
    return result.ok ? done(viewer, id) : result;
  });
}

export async function resumeJob(viewer: CompanyViewer, id: string): Promise<ActionResult> {
  const found = await managed(viewer, id);
  if (!found.ok) return found;
  const design = jobDesignSchema.safeParse(found.job.design);
  if (!design.success) return { ok: false, status: 409, error: 'This job has no valid design.' };
  const nextRunAt = nextScheduledAt(design.data.schedule, new Date());
  return transition(viewer, found.job, ['paused'], { status: 'active', ...(nextRunAt ? { nextRunAt } : {}) }, 'resumed');
}

export async function archiveJob(viewer: CompanyViewer, id: string): Promise<ActionResult> {
  const found = await managed(viewer, id);
  if (!found.ok) return found;
  if (found.job.status === 'archived') return done(viewer, id);
  const result = await transition(viewer, found.job, ['designing', 'proposed', 'testing', 'ready', 'active', 'paused', 'done', 'failed', 'needs_answers', 'rejected'], { status: 'archived' }, 'archived');
  if (result.ok) await Promise.all([
    Job.updateOne({ _id: found.job._id, status: 'archived' }, { $unset: { nextRunAt: '' } }),
    JobRun.updateMany({ jobId: found.job._id, status: 'running', executionStartedAt: { $exists: false } }, { $set: { status: 'failed', finishedAt: new Date(), error: 'Cancelled because this responsibility was deleted.' }, $unset: { leaseExpiresAt: '', queueSlot: '' } }),
    cancelPropertyOverviewForJob(found.job._id, 'Cancelled because the job was archived.'),
  ]);
  return result.ok ? done(viewer, id) : result;
}

// ---------- Publishing ----------

/** Creates a publishing job from a confirmed plan and starts its dry run at once. */
export async function createPublishing(viewer: CompanyViewer, raw: unknown): Promise<ActionResult & { dryRunId?: string }> {
  const created = await createPublishingJob(viewer, raw);
  if (!created.ok) return created;
  return approveJob(viewer, created.jobId, { completion: 'automatic' });
}

export type PublishingAction = 'publishing_settings' | 'mark_posted' | 'skip_post' | 'remove_post' | 'edit_post' | 'post_now' | 'refill_post' | 'rebuild_launch';

/**
 * Settings are for managers. Anyone who can see the job may handle its ready-to-post cards: they are the
 * people the job notifies to post them.
 */
async function completePostedSpotlight(viewer: CompanyViewer, job: JobLean, deliveryId: string) {
  if (!Types.ObjectId.isValid(deliveryId)) return false;
  const delivery = await PublishDelivery.findOne({ _id: deliveryId, jobId: job._id, organizationId: job.organizationId, status: 'posted' }).select('itemId').lean();
  if (!delivery) return false;
  const item = await PublishItem.findOne({ _id: delivery.itemId, jobId: job._id, organizationId: job.organizationId }).select('key').lean();
  if (!item?.key.startsWith('signature:')) return false;
  const domain = item.key.slice('signature:'.length);
  const run = await JobRun.findOneAndUpdate({ jobId: job._id, organizationId: job.organizationId,
    status: { $in: ['needs_review', 'completed'] }, 'output.records.values.prospect_domain': domain },
    { $set: { status: 'completed', decidedByUserId: new Types.ObjectId(viewer.userId), decisionNote: 'Signature post published.' } },
    { new: true, sort: { createdAt: -1 } }).lean();
  if (!run) return false;
  if (!run.dryRun) return true;
  const design = jobDesignSchema.safeParse(job.design);
  if (!design.success || design.data.schedule.kind === 'once') return true;
  const nextRunAt = nextScheduledAt(design.data.schedule, new Date());
  await Job.updateOne({ _id: job._id, status: 'testing' },
    { $set: { status: 'ready', nextRunAt }, $push: { events: historyEvent(viewer, 'dry_run_accepted', 'Signature sample posted; recurring schedule enabled.') } });
  return true;
}

export async function publishingAction(viewer: CompanyViewer, id: string, action: PublishingAction, body: Record<string, unknown>): Promise<(ActionResult & { finish?: () => Promise<void> }) | { ok: true; postedId: string; finish: () => Promise<void> }> {
  const found = await retryDatabaseRead('publishing.authorize', () => managed(viewer, id, { anyMember: !['publishing_settings', 'remove_post'].includes(action) }));
  if (!found.ok) return found;
  if (!['social_publish','casino_discovery','signature_outreach'].includes(jobDesignSchema.safeParse(found.job.design).data?.skill ?? '')) return { ok: false, status: 400, error: 'This job has no publishing actions.' };
  const deliveryId = typeof body.deliveryId === 'string' ? body.deliveryId : '';
  // Return a receipt immediately after the guarded write. Only the winning
  // request may release follow-up posts. Older clients still expect a full job.
  if (action === 'mark_posted' && body.receiptOnly === true) {
    const saved = await markPostedOnly(found.job, deliveryId, viewer.userId, typeof body.postedUrl === 'string' ? body.postedUrl : undefined);
    if (!saved.ok) return saved;
    return { ok: true, postedId: deliveryId, finish: async () => {
      if (jobDesignSchema.safeParse(found.job.design).data?.skill === 'signature_outreach') {
        await completePostedSpotlight(viewer, found.job, deliveryId);
      }
      await finishMarkedPost(found.job, deliveryId, viewer.userId);
    } };
  }
  if (action === 'rebuild_launch') {
    const started = await startLaunchRewrite(found.job, deliveryId);
    if (!started.ok) return started;
    const shown = await retryDatabaseRead('publishing.refresh', () => done(viewer, id)).catch((error): ActionResult => {
      console.error('[publishing] rewrite started but the job could not be read', error);
      return { ok: false, status: 409, error: 'The rewrite has started. Refresh this job in a few minutes to see it.' };
    });
    return { ...shown, finish: started.finish };
  }
  const result =
    // A settings save only sets values, so a dropped connection can safely be retried.
    action === 'publishing_settings' ? await retryIdempotentWrite('publishing.settings', () => updatePublishingSettings(viewer, found.job, body.settings))
    : action === 'mark_posted' ? await markPosted(found.job, deliveryId, viewer.userId, typeof body.postedUrl === 'string' ? body.postedUrl : undefined)
    : action === 'skip_post' ? await skipDelivery(found.job, deliveryId, viewer.userId)
    : action === 'remove_post' ? await removeSkippedDelivery(found.job, deliveryId, viewer.userId)
    : action === 'refill_post' ? await refillAdminDelivery(found.job, deliveryId)
      : action === 'edit_post' ? await editDelivery(found.job, deliveryId, { title: typeof body.title === 'string' ? body.title : undefined, body: typeof body.body === 'string' ? body.body : undefined, values: body.values })
    : await postDeliveryNow(found.job, deliveryId, viewer.userId);
  if (['mark_posted', 'post_now'].includes(action) && jobDesignSchema.safeParse(found.job.design).data?.skill === 'signature_outreach' && (result.ok || result.status === 409)) {
    const reconciled = await completePostedSpotlight(viewer, found.job, deliveryId);
    if (reconciled) return retryDatabaseRead('publishing.refresh', () => done(viewer, id));
  }
  if (!result.ok) return result;
  return retryDatabaseRead('publishing.refresh', () => done(viewer, id));
}

// ---------- Background ----------

export { executeJobRun };

/** Claims due recurring jobs and creates their runs. Each job advances before its run starts, so cron retries cannot duplicate it. */
export async function claimDueJobRuns(now = new Date(), limit = 2, jobId?: Types.ObjectId): Promise<string[]> {
  const candidates = await Job.find({ ...(jobId ? { _id: jobId } : {}), status: { $in: ['ready', 'active'] }, 'design.skill': { $nin: ['brand_voice', 'marketing_plan'] }, nextRunAt: { $lte: now }, companyId: { $nin: await archivedCompanyIds() } })
    .sort({ nextRunAt: 1 })
    .limit(Math.max(1, Math.min(limit, 10)))
    .lean<JobLean[]>();
  const runIds: string[] = [];
  for (const job of candidates) {
    const design = jobDesignSchema.safeParse(job.design);
    if (!design.success || design.data.schedule.kind === 'once' || !deliveryRunnable(design.data)) continue;
    const nextRunAt = nextScheduledAt(design.data.schedule, now);
    if (design.data.schedule.kind === 'goal') {
      const progress = await readGoalProgress(job._id,design.data,now);
      if (!progress.canStart) {
        await Job.updateOne({_id:job._id,nextRunAt:job.nextRunAt},{$set:{nextRunAt}});
        continue;
      }
    }
    // A named job was asked for directly. Otherwise a run waits for a checked lead while the background check still has some to look at.
    const waitUntil = jobId ? null : await waitForLead(job, design.data, now);
    if (waitUntil) {
      await Job.updateOne({ _id: job._id, nextRunAt: job.nextRunAt }, { $set: { nextRunAt: waitUntil, 'leadStock.waitingSince': job.leadStock?.waitingSince ?? now },
        ...(job.leadStock?.waitingSince ? {} : { $push: { events: historyEvent(null, 'waiting_for_lead', 'No checked lead is ready yet. Nucleas is checking more in the background and starts this run when one passes, or within a day.') } }) }, { timestamps: false });
      continue;
    }
    const runId = new Types.ObjectId();
    const startedAt = new Date();
    const claimed = await aiTransaction(async session => {
      if (await JobRun.exists({ jobId: job._id, status: 'running' }).session(session)) return false;
      const changed = await Job.updateOne(
        { _id: job._id, status: { $in: ['ready', 'active'] }, nextRunAt: job.nextRunAt },
        { $set: { status: 'active', lastRunAt: now, ...(nextRunAt ? { nextRunAt } : {}) }, $unset: { 'leadStock.waitingSince': '' }, $push: { events: historyEvent(null, 'scheduled_run_started') } },
        { session }
      );
      if (!changed.modifiedCount) return false;
      await JobRun.create([{
        _id: runId, organizationId: job.organizationId, jobId: job._id, companyId: job.companyId,
        dryRun: false, trigger: 'scheduled', status: 'running', startedAt, ...initialRunLease(undefined, startedAt),
        progress: ['Starting scheduled run'],
        progressState: { stage: 'preparing', label: 'Preparing the scheduled run', percent: 5, updatedAt: startedAt },
      }], { session });
      return true;
    });
    if (claimed) runIds.push(String(runId));
  }
  return runIds;
}

/** Reconciles expired run leases and legacy runs that predate leases. */
export async function sweepJobs(now = new Date()): Promise<{ runsFailed: number; designsFailed: number }> {
  const cutoff = new Date(now.getTime() - STUCK_MS);
  // Only the read-only research phase opts in. Requeue the same run, fenced
  // against a concurrent heartbeat, and stop recovery after two interruptions.
  await JobRun.updateMany({ status: 'running', $or: [{ 'researchCheckpoint.key': { $exists: true } }, { 'researchDraft.key': { $exists: true } }],
    leaseExpiresAt: { $lte: now }, attempt: { $lt: 3 }, executionStartedAt: { $exists: true } }, {
    $inc: { attempt: 1 }, $set: { queuedAt: now, leaseExpiresAt: new Date(now.getTime() + 86400000) },
    $unset: { executionStartedAt: '', leaseOwner: '', queueSlot: '' },
  });
  const expired = {
    status: 'running',
    leaseOwner: { $ne: PROPERTY_OVERVIEW_QUEUE_OWNER },
    $or: [
      { leaseExpiresAt: { $lte: now } },
      { leaseExpiresAt: { $exists: false }, updatedAt: { $lt: cutoff } },
    ],
  };
  const stale = await JobRun.find(expired).select('_id jobId dryRun propertyOverviewId leaseOwner attempt').lean<{ _id: Types.ObjectId; jobId: Types.ObjectId; dryRun: boolean; propertyOverviewId?: Types.ObjectId; leaseOwner?: string; attempt?: number }[]>();
  const external = stale.filter((run) => run.propertyOverviewId);
  if (external.length) {
    // Partial crawl pages are not a usable report. Delete them before status writes so a crawl that
    // exhausted a storage quota can recover the database instead of leaving every write blocked.
    await PropertyPage.deleteMany({ overviewId: { $in: external.map((run) => run.propertyOverviewId!) } });
    await PropertyPage.updateMany(
      { $or: [{ htmlSnapshot: { $exists: true } }, { renderedText: { $exists: true } }] },
      { $unset: { htmlSnapshot: '', renderedText: '' } }
    );
  }
  const runs = stale.length
    ? await JobRun.updateMany(
        { ...expired, _id: { $in: stale.map((run) => run._id) } },
        { $set: { status: 'failed', error: 'The worker stopped reporting progress and its run lease expired. You can retry it.', finishedAt: now, progressState: { stage: 'complete', label: 'Worker lease expired', percent: 100, updatedAt: now } }, $unset: { leaseExpiresAt: '' } }
      )
    : { modifiedCount: 0 };
  const failedSamples = stale.filter((run) => run.dryRun).map((run) => run.jobId);
  if (failedSamples.length) await Job.updateMany({ _id: { $in: failedSamples }, status: 'testing' }, { $set: { status: 'proposed' } });
  if (external.length) {
    await Promise.all([
      Job.updateMany({ _id: { $in: external.map((run) => run.jobId) }, status: 'active' }, { $set: { status: 'failed', error: 'The Company Overview stopped reporting progress and timed out.' } }),
      PropertyOverview.updateMany({ _id: { $in: external.map((run) => run.propertyOverviewId!) }, status: { $in: ['dispatching', 'crawling'] } }, { $set: { status: 'failed', completedAt: now, progress: 'Timed out', error: 'The VPS crawl stopped reporting progress.' } }),
    ]);
  }
  const designs = await Job.updateMany({ status: 'designing', planningBudgetWait: { $exists: false }, updatedAt: { $lt: cutoff } }, { $set: { status: 'failed', error: 'Designing the job timed out. Try again.' } });
  return { runsFailed: runs.modifiedCount ?? 0, designsFailed: designs.modifiedCount ?? 0 };
}
