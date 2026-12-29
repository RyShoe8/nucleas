import 'server-only';
import { getDomain } from 'tldts';
import { Types } from 'mongoose';
import { browserNavigate } from '@/lib/ai/tools/browserClient';
import { webFetch } from '@/lib/ai/tools/webFetch';
import { isSafePublicHttpsUrl } from '@/lib/ai/tools/ssrf';
import { getCompanyProfile, isCompanyManager, type CompanyViewer } from '@/lib/companies/companyProfile';
import { Job, JobRun } from '@/lib/models/Job';
import { LinkOpportunity, LINK_OPPORTUNITY_STATUSES, type LinkOpportunityStatus } from '@/lib/models/LinkOpportunity';
import { jobRunOutputSchema, jobDesignSchema, deliveryRunnable, type JobRunOutput } from './schema';
import { nextScheduledAt } from './schedule';
import type { LinkSubmissionView, PreviousLinkSubmissionView } from './linkSettings';
import { webSearch } from '@/lib/ai/tools/webSearch';
import { nextRecheckAt } from './directoryScore';
import { recordDirectoryOutcome, type DirectoryOutcome } from './directoryTracking';
import { sha256Hex } from '@/lib/security/sha256';

const VERIFY_AGAIN_MS = 7 * 24 * 60 * 60 * 1000;

export interface LinkOpportunityView {
  submission?: LinkSubmissionView;
  previousSubmissions?: PreviousLinkSubmissionView[];
  id: string;
  runId: string;
  runStartedAt?: string;
  status: LinkOpportunityStatus;
  opportunityUrl: string;
  targetUrl: string | null;
  liveLinkUrl: string | null;
  values: Record<string, unknown>;
  sources: string[];
  note: string | null;
  submittedAt: string | null;
  lastVerifiedAt: string | null;
  nextVerificationAt: string | null;
  verificationMessage: string | null;
  /** When a search engine was seen returning the listing page. */
  indexedAt: string | null;
  updatedAt: string;
}

type OpportunityLean = {
  submission?: LinkSubmissionView;
  history?: { at: Date; userId?: Types.ObjectId; submission?: LinkSubmissionView & { startedAt?: Date; finishedAt?: Date } }[];
  _id: Types.ObjectId;
  runId: Types.ObjectId;
  status: LinkOpportunityStatus;
  opportunityUrl: string;
  targetUrl?: string;
  liveLinkUrl?: string;
  values: Record<string, unknown>;
  sources?: string[];
  note?: string;
  submittedAt?: Date;
  lastVerifiedAt?: Date;
  nextVerificationAt?: Date;
  verificationMessage?: string;
  indexedAt?: Date;
  updatedAt: Date;
};

function view(row: OpportunityLean): LinkOpportunityView {
  const submissionView = (submission: LinkSubmissionView): LinkSubmissionView => ({ state: submission.state, message: submission.message, ...(submission.movedOn ? { movedOn: true } : {}), receipt: submission.receipt, contact: submission.contact });
  return {
    id: String(row._id),
    runId: String(row.runId),
    status: row.status,
    ...(row.submission ? { submission: submissionView(row.submission) } : {}),
    previousSubmissions: (row.history ?? []).flatMap(entry => entry.submission ? [{ retryAllowedAt: entry.at.toISOString(), retryAllowedBy: entry.userId ? String(entry.userId) : null, startedAt: entry.submission.startedAt?.toISOString() ?? null, finishedAt: entry.submission.finishedAt?.toISOString() ?? null, submission: submissionView(entry.submission) }] : []),
    opportunityUrl: row.opportunityUrl,
    targetUrl: row.targetUrl ?? null,
    liveLinkUrl: row.liveLinkUrl ?? null,
    values: row.values,
    sources: row.sources ?? [],
    note: row.note ?? null,
    submittedAt: row.submittedAt?.toISOString() ?? null,
    lastVerifiedAt: row.lastVerifiedAt?.toISOString() ?? null,
    nextVerificationAt: row.nextVerificationAt?.toISOString() ?? null,
    verificationMessage: row.verificationMessage ?? null,
    indexedAt: row.indexedAt?.toISOString() ?? null,
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function normalizeUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  try {
    const url = new URL(raw.trim());
    if (!['http:', 'https:'].includes(url.protocol)) return null;
    url.hash = '';
    url.hostname = url.hostname.toLowerCase();
    if (url.pathname !== '/') url.pathname = url.pathname.replace(/\/+$/, '');
    return url.toString();
  } catch {
    return null;
  }
}

function fingerprint(opportunityUrl: string, targetUrl: string | null): string {
  return sha256Hex(`${opportunityUrl}\n${targetUrl ?? ''}`);
}

/** A missing page is excluded across this company's jobs and target pages, not its whole domain. */
export async function missingLinkOpportunityUrls(organizationId: Types.ObjectId, companyId: Types.ObjectId, urls: string[]): Promise<Set<string>> {
  const normalized = urls.map(normalizeUrl).filter((url): url is string => Boolean(url));
  const rows = await LinkOpportunity.find({ organizationId, companyId, status: 'nonexistent', opportunityUrl: { $in: normalized } })
    .select('opportunityUrl').lean<{ opportunityUrl: string }[]>();
  return new Set(rows.map((row) => row.opportunityUrl));
}

export async function rememberMissingLinkOpportunity(input: {
  organizationId: Types.ObjectId; companyId: Types.ObjectId; projectId?: Types.ObjectId;
  jobId: Types.ObjectId; runId: Types.ObjectId; record: JobRunOutput['records'][number]; reason: string;
}): Promise<void> {
  const opportunityUrl = normalizeUrl(input.record.values.opportunity_url);
  if (!opportunityUrl) return;
  const now = new Date();
  const note = input.reason.slice(0, 500);
  // Also retire older recommendations for the same page, including a different target URL.
  const retired = await LinkOpportunity.updateMany({ organizationId: input.organizationId, companyId: input.companyId, opportunityUrl, status: { $ne: 'nonexistent' } }, {
    $set: { status: 'nonexistent', verificationMessage: note, lastVerifiedAt: now },
    $unset: { nextVerificationAt: '' },
    $push: { history: { at: now, status: 'nonexistent', note } },
  });
  if (retired.modifiedCount) return;
  await LinkOpportunity.updateOne({ jobId: input.jobId, fingerprint: fingerprint(opportunityUrl, null) }, {
    $setOnInsert: { organizationId: input.organizationId, companyId: input.companyId, projectId: input.projectId, jobId: input.jobId,
      runId: input.runId, fingerprint: fingerprint(opportunityUrl, null), opportunityUrl, values: input.record.values, sources: input.record.sources },
    $set: { status: 'nonexistent', verificationMessage: note, lastVerifiedAt: now },
    $unset: { nextVerificationAt: '' },
    $push: { history: { at: now, status: 'nonexistent', note } },
  }, { upsert: true });
}

export async function syncLinkOpportunities(input: {
  organizationId: Types.ObjectId;
  companyId: Types.ObjectId;
  projectId?: Types.ObjectId;
  jobId: Types.ObjectId;
  runId: Types.ObjectId;
  output: JobRunOutput;
  approved?: boolean;
}): Promise<void> {
  for (const record of input.output.records) {
    const opportunityUrl = normalizeUrl(record.values.opportunity_url);
    if (!opportunityUrl) continue;
    if ((await missingLinkOpportunityUrls(input.organizationId, input.companyId, [opportunityUrl])).has(opportunityUrl)) continue;
    const targetUrl = normalizeUrl(record.values.target_url);
    const status: LinkOpportunityStatus = input.approved ? 'approved' : 'recommended';
    await LinkOpportunity.updateOne(
      { jobId: input.jobId, fingerprint: fingerprint(opportunityUrl, targetUrl) },
      {
        $setOnInsert: {
          organizationId: input.organizationId,
          companyId: input.companyId,
          ...(input.projectId ? { projectId: input.projectId } : {}),
          jobId: input.jobId,
          runId: input.runId,
          fingerprint: fingerprint(opportunityUrl, targetUrl),
          opportunityUrl,
          ...(targetUrl ? { targetUrl } : {}),
          status,
          values: record.values,
          sources: record.sources,
          history: [{ at: new Date(), status, note: input.approved ? 'Automatically approved after a clean automatic run.' : 'Recommended by Nucleas.' }],
        },
      },
      { upsert: true }
    );
  }
}

// A saved result can outlive the worker that was populating the review queue.
// Replaying the insert-only projection preserves decisions already made by reviewers.
export async function recoverPendingLinkResults(limit = 10) {
  const runs = await JobRun.find({ linkResultPending: true }).sort({ updatedAt: 1 }).limit(limit)
    .select('organizationId companyId jobId status output').lean();
  for (const run of runs) {
    const job = await Job.findOne({ _id: run.jobId, companyId: run.companyId, organizationId: run.organizationId }).select('projectId status').lean();
    const parsed = jobRunOutputSchema.safeParse(run.output);
    if (job && !['archived', 'rejected'].includes(job.status) && parsed.success && ['completed', 'needs_review'].includes(run.status)) {
      await syncLinkOpportunities({ organizationId: run.organizationId, companyId: run.companyId, projectId: job.projectId ?? undefined,
        jobId: run.jobId, runId: run._id, output: parsed.data, approved: run.status === 'completed' });
    }
    await JobRun.updateOne({ _id: run._id, status: run.status, linkResultPending: true }, { $unset: { linkResultPending: '' } });
  }
}

type RunStart = { _id: Types.ObjectId; startedAt: Date };
export async function listLinkOpportunities(jobId: Types.ObjectId, focusId?: string, recent: RunStart[] = []): Promise<LinkOpportunityView[]> {
  const rows = await LinkOpportunity.find({ jobId, dismissedAt: { $exists: false } }).sort({ updatedAt: -1 }).limit(200).lean<OpportunityLean[]>();
  if(focusId&&Types.ObjectId.isValid(focusId)&&!rows.some(r=>String(r._id)===focusId)){
    const focus=await LinkOpportunity.findOne({_id:new Types.ObjectId(focusId),jobId,dismissedAt:{$exists:false}}).lean<OpportunityLean>();
    if(focus)rows.unshift(focus);
  }
  // History can outlive the recent run window. Only load missing timestamps, never full run outputs.
  const starts = new Map(recent.map(run => [String(run._id), run.startedAt]));
  const missing = [...new Set(rows.map(row => String(row.runId)).filter(id => !starts.has(id) && Types.ObjectId.isValid(id)))];
  if (missing.length) {
    const older = await JobRun.find({ jobId, _id: { $in: missing } }).select('startedAt').lean<RunStart[]>();
    for (const run of older) starts.set(String(run._id), run.startedAt);
  }
  return rows.map(row => ({ ...view(row), runStartedAt: starts.get(String(row.runId))?.toISOString() }));
}

export type SubmittedSite = {
  id: string; url: string; submittedAt: string | null; checkedAt: string | null;
  state: 'Active' | 'Pending' | 'Not found' | 'Unverified' | 'Removed' | 'Declined' | 'Expired';
};

/** Independent of the review queue's 200-card limit. Never send form data or receipts here. */
export async function submittedSites(jobId: Types.ObjectId): Promise<SubmittedSite[]> {
  const rows = await LinkOpportunity.aggregate<{
    _id: Types.ObjectId; status: LinkOpportunityStatus; opportunityUrl: string; liveLinkUrl?: string;
    submittedAt?: Date; lastVerifiedAt?: Date; last?: { at: Date; verification?: string };
  }>([
    { $match: { jobId, dismissedAt: { $exists: false }, $or: [
      { submittedAt: { $type: 'date' } }, { status: { $in: ['submitted', 'live', 'removed', 'submission_rejected'] } },
    ] } },
    { $project: { status: 1, opportunityUrl: 1, liveLinkUrl: 1, submittedAt: 1, lastVerifiedAt: 1, last: { $arrayElemAt: ['$history', -1] } } },
    { $sort: { submittedAt: -1, _id: -1 } },
  ]);
  return rows.map(row => {
    const result = row.last?.verification;
    const state = row.status === 'submission_rejected' ? 'Declined' : row.status === 'expired' ? 'Expired'
      : result === 'unavailable' ? 'Unverified' : row.status === 'removed' ? 'Removed'
      : result === 'not_found' ? 'Not found' : row.status === 'live' && result === 'found' ? 'Active'
      : row.status === 'submitted' ? 'Pending' : 'Unverified';
    return { id: String(row._id), url: row.liveLinkUrl || row.opportunityUrl, state,
      submittedAt: row.submittedAt?.toISOString() ?? null, checkedAt: row.lastVerifiedAt?.toISOString() ?? null };
  });
}

/** Compact strategy memory for the next recommendation run. */
export async function linkOpportunityMemory(jobId: Types.ObjectId, limit = 80): Promise<string> {
  const job = await Job.findById(jobId).select('organizationId companyId').lean<{ organizationId: Types.ObjectId; companyId: Types.ObjectId }>();
  const missing = job ? await LinkOpportunity.find({ organizationId: job.organizationId, companyId: job.companyId, status: 'nonexistent' })
    .select('opportunityUrl').lean<{ opportunityUrl: string }[]>() : [];
  const rows = await LinkOpportunity.find(job ? { organizationId: job.organizationId, companyId: job.companyId } : { jobId })
    .sort({ updatedAt: -1 })
    .limit(limit)
    .select('status opportunityUrl targetUrl values note verificationMessage')
    .lean<Array<{ status: LinkOpportunityStatus; opportunityUrl: string; targetUrl?: string; values?: Record<string, unknown>; note?: string; verificationMessage?: string }>>();
  const history = rows.map((row) => {
    const type = typeof row.values?.opportunity_type === 'string' ? row.values.opportunity_type : 'opportunity';
    const reason = typeof row.values?.strategic_reason === 'string' ? row.values.strategic_reason.slice(0, 180) : '';
    return `- ${row.status}: ${type} ${row.opportunityUrl}${row.targetUrl ? ` -> ${row.targetUrl}` : ''}${reason ? ` | strategy: ${reason}` : ''}${row.note ? ` | feedback: ${row.note}` : ''}${row.verificationMessage ? ` | verification: ${row.verificationMessage}` : ''}`;
  }).join('\n');
  return [missing.length ? `PERMANENT EXCLUSIONS: These exact pages do not exist. Never recommend them again, even for a different target page or job.\n${missing.map((row) => `- ${row.opportunityUrl}`).join('\n')}` : '', history].filter(Boolean).join('\n');
}

const TRANSITIONS: Record<LinkOpportunityStatus, LinkOpportunityStatus[]> = {
  recommended: ['saved', 'approved', 'rejected', 'submitted'],
  saved: ['approved', 'rejected', 'submitted'],
  approved: ['saved', 'rejected', 'submitted'],
  rejected: ['saved', 'approved', 'submitted'],
  submitted: ['submitted', 'live', 'submission_rejected'],
  live: ['removed'],
  submission_rejected: ['saved', 'rejected', 'submitted', 'expired'],
  removed: ['live', 'expired'],
  expired: ['saved'],
  nonexistent: [],
};

/** Clear deferred/declined cards without clearing their decision, dedupe key or submission receipt. */
export async function removeLinkOpportunity(viewer: CompanyViewer, jobId: string, opportunityId: string): Promise<{ ok: true } | { ok: false; status: 403 | 404 | 409; error: string }> {
  if (!isCompanyManager(viewer)) return { ok: false, status: 403, error: 'Only managers and administrators can remove opportunities.' };
  if (!Types.ObjectId.isValid(jobId) || !Types.ObjectId.isValid(opportunityId)) return { ok: false, status: 404, error: 'Opportunity not found.' };
  const job = await Job.findOne({ _id: jobId, organizationId: viewer.organizationId }).select('companyId').lean();
  if (!job || !await getCompanyProfile(viewer, String(job.companyId))) return { ok: false, status: 404, error: 'Job not found.' };
  const scope = { _id: opportunityId, jobId, companyId: job.companyId, organizationId: viewer.organizationId };
  const row = await LinkOpportunity.findOne(scope).lean();
  if (!row) return { ok: false, status: 404, error: 'Opportunity not found.' };
  if (row.dismissedAt) return { ok: true };
  if (!['saved', 'rejected'].includes(row.status) || ['queued', 'submitting'].includes(row.submission?.state ?? '')) return { ok: false, status: 409, error: 'Only saved-for-later or rejected opportunities without a submission in progress can be removed.' };
  const now = new Date();
  const changed = await LinkOpportunity.updateOne({ ...scope, status: row.status, updatedAt: row.updatedAt, dismissedAt: { $exists: false }, 'submission.state': { $nin: ['queued', 'submitting'] } }, {
    $set: { dismissedAt: now, dismissedByUserId: new Types.ObjectId(viewer.userId) },
    $push: { history: { at: now, status: row.status, userId: new Types.ObjectId(viewer.userId), note: 'Removed from work lists. The decision and submission receipts are retained.' } },
  });
  return changed.modifiedCount ? { ok: true } : { ok: false, status: 409, error: 'The opportunity changed. Refresh and try again.' };
}

export async function updateLinkOpportunity(
  viewer: CompanyViewer,
  jobId: string,
  opportunityId: string,
  input: { status: unknown; note?: unknown; liveLinkUrl?: unknown; localReceipt?: {attemptId:string; pending:boolean} }
): Promise<{ ok: true } | { ok: false; status: 400 | 403 | 404 | 409; error: string }> {
  if (!isCompanyManager(viewer)) return { ok: false, status: 403, error: 'Only managers and administrators can update opportunities.' };
  if (!Types.ObjectId.isValid(jobId) || !Types.ObjectId.isValid(opportunityId)) return { ok: false, status: 404, error: 'Opportunity not found.' };
  if (!LINK_OPPORTUNITY_STATUSES.includes(input.status as LinkOpportunityStatus)) return { ok: false, status: 400, error: 'Invalid opportunity status.' };
  const row = await LinkOpportunity.findOne({ _id: new Types.ObjectId(opportunityId), jobId: new Types.ObjectId(jobId), organizationId: viewer.organizationId, dismissedAt: { $exists: false } });
  if (!row) return { ok: false, status: 404, error: 'Opportunity not found.' };
  const job = await Job.findOne({ _id: row.jobId, organizationId: viewer.organizationId, 'design.skill': 'link_building', status: { $nin: ['archived', 'rejected'] } }).select('submissionContact').lean();
  if (!job) return { ok: false, status: 409, error: 'This responsibility is no longer available.' };
  if (row.submission && ['queued', 'submitting'].includes(row.submission.state)) return { ok: false, status: 409, error: 'Wait for the pending submission to finish before changing its status.' };
  const local = input.localReceipt;
  if (local && (input.status !== 'submitted' || row.submission?.state !== 'uncertain' || row.submission.attemptId !== local.attemptId)) {
    return {ok:false,status:409,error:'The local attempt has changed.'};
  }
  const status = input.status as LinkOpportunityStatus;
  if (!TRANSITIONS[row.status as LinkOpportunityStatus].includes(status)) return { ok: false, status: 409, error: `A ${row.status.replace('_', ' ')} opportunity cannot move directly to ${status.replace('_', ' ')}.` };
  const note = typeof input.note === 'string' && input.note.trim() ? input.note.trim().slice(0, 1000) : undefined;
  const liveLinkUrl = normalizeUrl(input.liveLinkUrl);
  if (input.liveLinkUrl && (!liveLinkUrl || !isSafePublicHttpsUrl(liveLinkUrl))) {
    return { ok: false, status: 400, error: 'The submitted page must be a safe public HTTPS URL.' };
  }
  if (status === 'live' && !liveLinkUrl && !row.liveLinkUrl) {
    return { ok: false, status: 400, error: 'Add the submitted or live page URL so Nucleas can verify it.' };
  }
  if (row.status === 'submitted' && status === 'submitted' && !liveLinkUrl) return { ok: false, status: 400, error: 'Add a page URL to update this submission.' };
  const now = new Date();
  const previousStatus = row.status;
  row.status = status;
  if (note) row.note = note;
  if (liveLinkUrl) row.liveLinkUrl = liveLinkUrl;
  if (status === 'submitted' && previousStatus !== 'submitted') row.submittedAt = now;
  if ((status === 'submitted' || status === 'live') && row.liveLinkUrl) row.nextVerificationAt = now;
  else row.nextVerificationAt = undefined;
  row.history.push({ at: now, status, userId: new Types.ObjectId(viewer.userId), ...(note ? { note } : {}) });
  const changed = await LinkOpportunity.updateOne({ _id: row._id, status: previousStatus, updatedAt: row.updatedAt, dismissedAt: { $exists: false }, 'submission.state': { $nin: ['queued', 'submitting'] } }, {
    $set: { status: row.status, note: row.note, liveLinkUrl: row.liveLinkUrl, submittedAt: row.submittedAt, nextVerificationAt: row.nextVerificationAt, history: row.history,
      ...(status === 'submitted' && previousStatus !== 'submitted' ? { 'submission.state': 'submitted', 'submission.finishedAt': now, 'submission.message': local ? note : 'Marked as submitted by a manager.',
        ...(local ? { 'submission.executor':'local','submission.writeState':'confirmed','submission.receipt': {status:'submitted',message:note,confirmation:note,url:row.opportunityUrl,fields:[],steps:[],costMicros:0,progress:local.pending?'awaiting_moderation':'receipt_confirmed'} } : {}),
        ...(!row.submission?.contact && job.submissionContact ? { 'submission.contact': job.submissionContact } : {}) } : {}) },
  });
  if (!changed.modifiedCount) return { ok: false, status: 409, error: 'The opportunity changed. Refresh and try again.' };
  const outcome: DirectoryOutcome | null = status === previousStatus ? null : status === 'submitted' ? 'submitted' : status === 'live' ? 'approved' : status === 'submission_rejected' ? 'declined' : null;
  if (outcome) await recordDirectoryOutcome({ organizationId: row.organizationId, companyId: row.companyId }, row.opportunityUrl, outcome, row.values?.relevance_score);
  await settleLinkRunReview(row.organizationId, row.jobId, row.runId, viewer.userId);
  return { ok: true };
}

/** Per-opportunity decisions are the review. Do not make the person accept the same research again. */
export async function settleLinkRunReview(organizationId: Types.ObjectId, jobId: Types.ObjectId, runId: Types.ObjectId, userId: string): Promise<void> {
  const rows = await LinkOpportunity.find({ organizationId, jobId, runId }).select('status').lean();
  if (!rows.length || rows.some(row => row.status === 'recommended')) return;
  const rejected = rows.every(row => ['rejected', 'nonexistent'].includes(row.status));
  const run = await JobRun.findOneAndUpdate({ _id: runId, organizationId, jobId, status: 'needs_review' }, { $set: {
    status: rejected ? 'rejected' : 'completed',
    decidedByUserId: new Types.ObjectId(userId), decisionNote: 'Reviewed through the individual link opportunities. See their decision history.',
  } }, { new: true }).select('dryRun').lean();
  // Preserve the normal trial-run lifecycle without a second, identical approval screen.
  if (run?.dryRun) {
    const job = await Job.findOne({ _id: jobId, organizationId, status: 'testing' }).select('design').lean();
    const design = jobDesignSchema.safeParse(job?.design);
    if (!job || !design.success || design.data.skill !== 'link_building') return;
    const runnable = deliveryRunnable(design.data);
    const status = rejected ? 'proposed' : design.data.schedule.kind === 'once' && runnable ? 'done' : 'ready';
    const nextRunAt = !rejected && runnable ? nextScheduledAt(design.data.schedule, new Date()) : null;
    await Job.updateOne({ _id: jobId, organizationId, status: 'testing' }, {
      $set: { status, ...(nextRunAt ? { nextRunAt } : {}), ...(status === 'done' ? { completedAt: new Date() } : {}) },
      ...(!nextRunAt ? { $unset: { nextRunAt: '' } } : {}),
      $push: { events: { at: new Date(), userId: new Types.ObjectId(userId), action: rejected ? 'dry_run_rejected' : 'dry_run_accepted', note: 'Trial reviewed through its link opportunities.' } },
    });
  }
}

function domain(url: string) {
  if (!URL.canParse(url)) return null;
  const parsed = new URL(url);
  if (!['http:', 'https:'].includes(parsed.protocol)) return null;
  return getDomain(parsed.hostname, { allowPrivateDomains: true });
}

/** Either URL may move. Require an actual outgoing link between the two distinct sites. */
export function linksToSite(page: { url: string; links: string[] }, opportunity: string, target: string) {
  const sourceDomain = domain(opportunity), targetDomain = domain(target);
  return Boolean(sourceDomain && targetDomain && sourceDomain !== targetDomain && domain(page.url) === sourceDomain
    && page.links.some(link => domain(link) === targetDomain));
}

export async function verifyLinkOpportunity(opportunityId: string, now = new Date()): Promise<'found' | 'not_found' | 'unavailable'> {
  if (!Types.ObjectId.isValid(opportunityId)) return 'unavailable';
  const row = await LinkOpportunity.findById(opportunityId);
  const uncertain = row?.status==='approved' && row.submission?.state==='uncertain' && !row.submission.receipt?.handoff && !row.dismissedAt;
  if (!row?.targetUrl || (!uncertain && !['submitted', 'live', 'removed'].includes(row.status))) return 'unavailable';
  const directory = domain(row.opportunityUrl), target = domain(row.targetUrl);
  if (!directory || !target || directory === target) return 'unavailable';
  const saved = row.liveLinkUrl;
  let found = false;
  let unavailable = false;
  if (saved && domain(saved) === directory) {
    const page = await browserNavigate(saved).catch(() => webFetch(saved).catch(() => null));
    found = !!page && linksToSite(page, row.opportunityUrl, row.targetUrl);
    if (found && page) row.liveLinkUrl = page.url;
    unavailable = !page || domain(page.url) !== directory || ('thin' in page && page.thin && !found);
  }
  if (!found) {
    const result = await webSearch('site:' + directory + ' "' + target + '"', {
      depth: 'lite', limit: 8, organizationId: String(row.organizationId), signal: AbortSignal.timeout(10000),
    }).catch(() => null);
    const pages = [...new Set(result?.hits.map(hit => hit.url))].filter(url =>
      domain(url) === directory && isSafePublicHttpsUrl(url) && url !== saved);
    for (const url of pages.slice(0, 2)) {
      const page = await webFetch(url).catch(() => null);
      if (!page || !linksToSite(page, row.opportunityUrl, row.targetUrl)) continue;
      row.liveLinkUrl = page.url;
      row.indexedAt = now;
      found = true;
      break;
    }
    if (!found && !saved && !uncertain) {
      await LinkOpportunity.updateOne({ _id: row._id, updatedAt: row.updatedAt }, { $set: {
        nextVerificationAt: nextRecheckAt(row.submittedAt, now),
        verificationMessage: 'Waiting for a public listing with the target link.',
      } });
      return 'unavailable';
    }
  }
  if(uncertain){
    // A public outbound link satisfies the existing domain-level goal. It
    // cannot prove that our last POST caused it. Keep that receipt verbatim.
    const message=found?'Verified a live link from the destination. No additional submission was sent.':
      'No public link was verified. This does not rule out a pending listing. Check before retrying.';
    const checked=await LinkOpportunity.updateOne({_id:row._id,updatedAt:row.updatedAt,status:'approved',
      'submission.state':'uncertain',dismissedAt:null}, {
        $set:{verificationMessage:message,lastVerifiedAt:now,
          ...(found?{status:'live',liveLinkUrl:row.liveLinkUrl,nextVerificationAt:new Date(now.getTime()+VERIFY_AGAIN_MS)}:
            {'submission.message':message})},
        ...(!found?{$unset:{nextVerificationAt:''}}:{}),
        $push:{history:{at:now,status:found?'live':'approved',verification:found?'found':'unavailable',note:message}}
    });
    return found && checked.modifiedCount ? 'found':'unavailable';
  }
  const verification = found ? 'found' : unavailable ? 'unavailable' : 'not_found';
  const previous = row.status as LinkOpportunityStatus;
  const next: LinkOpportunityStatus = found ? 'live' : !unavailable && previous === 'live' ? 'removed' : previous;
  row.status = next;
  row.lastVerifiedAt = now;
  // Re-check approval and indexing 7 and 30 days after submission, then monthly.
  row.nextVerificationAt = row.submittedAt ? nextRecheckAt(row.submittedAt, now) : new Date(now.getTime() + VERIFY_AGAIN_MS);
  if (found && row.liveLinkUrl && !row.indexedAt && await listingIndexed(row.liveLinkUrl)) row.indexedAt = now;
  if (found && previous !== 'live') await recordDirectoryOutcome({ organizationId: row.organizationId, companyId: row.companyId }, row.opportunityUrl, 'approved', row.values?.relevance_score);
  row.verificationMessage = found ? 'A link to the target domain was found.' : unavailable ? 'The page could not be checked.' : 'No link to the target domain was found on the pages checked.';
  row.history.push({ at: now, status: next, verification, note: row.verificationMessage });
  await row.save();
  return verification;
}

/** Best effort: does a search engine return the listing page? Never throws; unknown counts as not yet. */
async function listingIndexed(url: string): Promise<boolean> {
  try {
    const want = normalizeUrl(url);
    const result = await webSearch(`"${url}"`, { depth: 'lite', limit: 10, signal: AbortSignal.timeout(20_000) });
    return result.hits.some(hit => normalizeUrl(hit.url) === want);
  } catch { return false; }
}

export async function verifyDueLinkOpportunities(now = new Date(), limit = 10): Promise<number> {
  const rows = await LinkOpportunity.find({ status: { $in: ['submitted', 'live', 'removed'] }, liveLinkUrl: { $type: 'string' }, nextVerificationAt: { $lte: now } })
    .sort({ nextVerificationAt: 1 })
    .limit(Math.max(1, Math.min(limit, 25)))
    .select('_id')
    .lean<{ _id: Types.ObjectId }[]>();
  // One read-only reconciliation per interrupted attempt, never a resubmission.
  if(rows.length<limit){
    const interrupted=await LinkOpportunity.findOne({status:'approved','submission.state':'uncertain',
      'submission.receipt.handoff':{$exists:false},targetUrl:{$type:'string'},dismissedAt:null,nextVerificationAt:{$lte:now}})
      .sort({nextVerificationAt:1}).select('_id').lean<{_id:Types.ObjectId}>();
    if(interrupted)rows.push(interrupted);
  }
  // Include legacy receipts without a listing address. Bound discovery to one site per pass.
  if (rows.length < limit) {
    const pending = await LinkOpportunity.findOne({ status: 'submitted', liveLinkUrl: null, dismissedAt: null,
      targetUrl: { $type: 'string' }, submittedAt: { $lte: new Date(now.getTime() - 86400000) },
      $or: [{ nextVerificationAt: null }, { nextVerificationAt: { $lte: now } }],
    }).sort({ nextVerificationAt: 1, submittedAt: 1 }).select('_id').lean<{ _id: Types.ObjectId }>();
    if (pending) rows.push(pending);
  }
  // Keep browser usage deliberately small on the shared VPS.
  for (let i = 0; i < rows.length; i += 2) {
    await Promise.all(rows.slice(i, i + 2).map((row) => verifyLinkOpportunity(String(row._id), now)));
  }
  return rows.length;
}

export async function bulkDecideRunOpportunities(runId: Types.ObjectId, decision: 'accept' | 'reject', viewer: CompanyViewer, note?: string): Promise<void> {
  const from = decision === 'accept' ? ['recommended', 'saved'] : ['recommended', 'saved', 'approved'];
  const status: LinkOpportunityStatus = decision === 'accept' ? 'approved' : 'rejected';
  await LinkOpportunity.updateMany(
    { runId, status: { $in: from }, 'submission.state': { $nin: ['queued', 'submitting'] } },
    {
      $set: { status, ...(note ? { note: note.slice(0, 1000) } : {}) },
      $push: { history: { at: new Date(), status, userId: new Types.ObjectId(viewer.userId), ...(note ? { note: note.slice(0, 1000) } : {}) } },
    }
  );
}

export async function viewerOwnsOpportunity(viewer: CompanyViewer, jobId: string, opportunityId: string): Promise<boolean> {
  if (!Types.ObjectId.isValid(jobId) || !Types.ObjectId.isValid(opportunityId)) return false;
  const ownsJob = await Job.exists({ _id: new Types.ObjectId(jobId), organizationId: viewer.organizationId });
  if (!ownsJob) return false;
  return Boolean(await LinkOpportunity.exists({ _id: new Types.ObjectId(opportunityId), jobId: new Types.ObjectId(jobId), organizationId: viewer.organizationId }));
}
