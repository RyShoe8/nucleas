import { workReliability } from './workReliability';
import { editResponsibility } from './jobs';
import { NextRequest } from 'next/server';
import { GET as runHistory } from '@/app/api/os/jobs/[id]/runs/route';
vi.mock('@/lib/companies/osRouteContext', () => ({ requireCompanyViewer: async () => admin }));
import { editWorkResult } from './resultEdits';
import { PublishItem, PublishDelivery } from '@/lib/models/Publishing';
import { WorkBudget } from '@/lib/models/WorkBudget';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import mongoose, { Types } from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server-core';

vi.mock('server-only', () => ({}));
// Teammate advice has its own tests; here it would use up the model replies these tests queue.
vi.mock('@/lib/companies/teamConsult', () => ({ teamAdviceForJob: async () => [], renderAdvice: () => '' }));
const setAside = vi.hoisted(() => ({ known: vi.fn(), save: vi.fn() }));
const stock = vi.hoisted(() => ({ ready: 0, unchecked: 0 }));
vi.mock('./linkProspects', () => ({ readyProspects: async () => Array.from({ length: stock.ready }), countDueProspects: async () => stock.unchecked, setProspectAside: (...args: unknown[]) => setAside.save(...args), sitesSetAside: async (_job: unknown, urls: string[]) => setAside.known(urls) ?? new Map(), linkProspectContext: async () => 'UNVERIFIED_DIRECTORY_QUEUE_MARKER', priorPlacementProblems: async () => [], rememberProspectOutcome: async () => undefined }));

const mocks = vi.hoisted(() => ({ design: vi.fn(), chat: vi.fn(), browser: vi.fn(), models: vi.fn(), select: vi.fn(), verify: vi.fn() }));
vi.mock('@/lib/casinoDiscovery/intake', () => ({ casinoIntake: async () => ({ inventory: async () => ({ casinos: [] }) }) }));
vi.mock('./designer', () => ({ designJob: (...args: unknown[]) => mocks.design(...args) }));
// The gap check has its own mock, so a test about something else sees only the calls it is about.
const research = vi.hoisted(() => ({ gaps: vi.fn(), pages: vi.fn() }));
vi.mock('@/lib/ai/companyChat', () => ({
  attemptCompanyCredentialChat: (input: { systemPrompt?: string }) => (input.systemPrompt?.startsWith('You check research') ? research.gaps(input) : mocks.chat(input)),
}));
vi.mock('@/lib/ai/research/pageChecks', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/ai/research/pageChecks')>()),
  checkPages: (...args: unknown[]) => research.pages(...args),
}));
vi.mock('@/lib/ai/engine/catalog', () => ({ listAvailableModels: (...args: unknown[]) => mocks.models(...args) }));
vi.mock('@/lib/ai/engine/select', () => ({
  readEngineSettings: async () => ({ defaultCostLevel: 'low', priceCeilings: { low: 1.5, medium: 5, high: null }, overrides: {} }),
  selectModel: (...args: unknown[]) => mocks.select(...args),
  isCostLevel: (v: unknown) => v === 'low' || v === 'medium' || v === 'high',
}));
vi.mock('@/lib/building/companyCode', () => ({ resolveCompanyRepository: async () => null }));
const search = vi.hoisted(() => ({ hits: [{ provider: 'searxng' }] as { provider: string }[] }));
vi.mock('@/lib/ai/tools/webSearch', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/lib/ai/tools/webSearch')>()), researchSearch: async () => ({ hits: search.hits, note: 'No hits from: searxng.' }) }));
// Page verification opens real pages; it has its own tests (opportunityPages.test.ts).
vi.mock('./opportunityPages', async (importOriginal) => ({ ...(await importOriginal<typeof import('./opportunityPages')>()), verifyOpportunity: (...args: unknown[]) => mocks.verify(...args) }));
vi.mock('@/lib/ai/tools/browserClient', () => ({ browserNavigate: (...args: unknown[]) => mocks.browser(...args) }));

import Client from '@/lib/models/Client';
import User from '@/lib/models/User';
import Employee from '@/lib/models/Employee';
import { Job, JobRun } from '@/lib/models/Job';
import { WatchMailbox } from '@/lib/models/Watch';
import { LinkOpportunity } from '@/lib/models/LinkOpportunity';
import Project from '@/lib/models/Project';
import { SeoBrief } from '@/lib/models/SeoBrief';
import { MarketingPlan } from '@/lib/models/MarketingPlan';
import { BrandVoice } from '@/lib/models/BrandVoice';
import { brandVoiceContext, getBrandVoice, updateBrandVoice } from '@/lib/brandVoice/service';
import { ArtifactRevision, artifactHistory } from './artifactHistory';
import { PropertyOverview, PropertyPage } from '@/lib/models/PropertyOverview';
import type { CompanyViewer } from '@/lib/companies/companyProfile';
import { publishingAction, answerQuestions, resumeBudgetWaitingPlan, retryDesign, approveJob, archiveJob, claimDueJobRuns, createJob, createTemplateJob, decideRun, executeJobRun, getJob, listJobs, pauseJob, renameJob, setJobCompletion, runDesign, runNow, sweepJobs } from './jobs';
import type { JobDesign } from './schema';
import { listLinkOpportunities, removeLinkOpportunity, updateLinkOpportunity, verifyLinkOpportunity, recoverPendingLinkResults, syncLinkOpportunities } from './linkOpportunities';
import { completePropertyOverviewJob, createPropertyOverviewJob, startPropertyOverviewJob, updatePropertyOverviewJob } from '@/lib/propertyOverview/job';
import { processPropertyOverviewQueue } from '@/lib/propertyOverview/crawler';
import { replaceCompanyOverview } from '@/lib/propertyOverview/storage';
import { claimJobRunExecution, heartbeatJobRun, initialRunLease, nextQueuedRunId, queueIfBusy, wakeJobQueue } from './runLifecycle';
import { updateMarketingPlan } from './marketingPlans';
import { ResearchEvidence } from './researchEvidence';
import { setLinkBuildingSettings } from './jobs';
import { setCompanyArchived } from '@/lib/companies/archive';

let replica: MongoMemoryReplSet;
const org = new Types.ObjectId();
const mailboxId = new Types.ObjectId();
const submissionContact = { email: 'listings@playbound.club', inboxKind: 'watch' as const, inboxId: String(mailboxId) };
let admin: CompanyViewer;
let member: CompanyViewer;
let companyId: string;
let projectId: string;

const DESIGN: JobDesign = {
  title: 'Add Deadlock to the catalog',
  category: 'data',
  instructions: 'Research the game Deadlock and collect its catalog details from primary sources.',
  fields: [
    { key: 'name', label: 'Name', type: 'text', required: true, description: '' },
    { key: 'release_date', label: 'Release date', type: 'date', required: true, description: '' },
    { key: 'website', label: 'Website', type: 'url', required: false, description: '' },
  ],
  sourcePolicy: 'Official sites and major outlets.',
  delivery: { method: 'nucleas', detail: 'Kept in Nucleas as a table.', setupSteps: [] },
  schedule: { kind: 'once' },
  recordsPerRun: 1,
  safeguards: [],
  recommendedCompletion: 'review',
  findings: ['The catalog lives in the PlayBound database with no write API.'],
  questions: [],
};

const QUESTION = {
  id: 'destination',
  question: 'How should new games reach the catalog?',
  why: 'Nothing outside the app can write to it.',
  options: [
    { id: 'intake', label: 'Signed intake endpoint (pull request)', detail: '' },
    { id: 'manual', label: 'A checklist I apply', detail: '' },
  ],
  recommended: 'intake',
};

const GOOD = JSON.stringify({ records: [{ values: { name: 'Deadlock', release_date: '2026-03-01', website: 'https://deadlock.example' }, sources: ['https://store.example/deadlock'] }], summary: 'Found it.', gaps: [] });

beforeAll(async () => {
  replica = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: 'wiredTiger', ip: '127.0.0.1' } });
  await mongoose.connect(replica.getUri('nucleas_jobs_test'));
}, 120_000);

afterAll(async () => {
  await mongoose.disconnect();
  await replica?.stop();
});

beforeEach(async () => {
  setAside.known.mockReset(); setAside.save.mockReset();
  vi.clearAllMocks();
  await WatchMailbox.deleteMany({});
  await WatchMailbox.create({ _id: mailboxId, organizationId: org, emailAddress: 'inbox@playbound.club', refreshTokenSealed: 'synthetic-only-token' });
  mocks.verify.mockReset().mockResolvedValue({ hard: [], soft: [] });
  await BrandVoice.deleteMany({});
  await ArtifactRevision.deleteMany({});
  await WorkBudget.deleteMany({});
  mocks.models.mockResolvedValue([]);
  mocks.select.mockImplementation(async (_org: string, need: string) => ({
    primary: need === 'review' ? { profileId: 'r'.repeat(24), model: 'gpt-6-sol', free: false, label: 'OpenAI' } : { profileId: 'w'.repeat(24), model: 'Qwen/Qwen2.5-Coder-14B-Instruct-AWQ', free: true, label: 'Rogly' },
    fallback: null,
  }));
  await Promise.all([Client.deleteMany({}), User.deleteMany({}), Employee.collection.deleteMany({}), Project.deleteMany({}), SeoBrief.deleteMany({}), MarketingPlan.deleteMany({}), Job.deleteMany({}), JobRun.deleteMany({}), LinkOpportunity.deleteMany({}), PropertyOverview.deleteMany({}), PropertyPage.deleteMany({})]);
  const user = await User.create({ email: 'owner@example.invalid', password: 'synthetic-pass', organizationId: String(org) });
  // Runs act as the job's creator, resolved from their employee record.
  await Employee.collection.insertOne({ userId: user._id, organizationId: String(org), role: 'Administrator', name: 'Owner', email: 'owner@example.invalid' });
  admin = { userId: String(user._id), organizationId: org, employeeId: null, role: 'Administrator' };
  member = { ...admin, role: 'User' };
  const company = await Client.create({ organizationId: org, name: 'Playbound.club', color: '#222', relationship: 'owned', domain: 'playbound.club' });
  companyId = String(company._id);
  const project = await Project.create({ userId: user._id, name: 'PlayBound', description: 'Game discovery', projectType: 'internal', category: 'website', color: '#222', status: 'launched', clientId: company._id });
  projectId = String(project._id);
  await SeoBrief.create({ organizationId: org, companyId: company._id, projectId: project._id, status: 'approved', projectName: 'PlayBound', summary: 'A game discovery site.', audience: 'Players looking for games and servers.', goals: ['Grow game discovery traffic'], primaryTopics: ['video games'], excludedTopics: ['schools'], geographicTargets: ['United States'], positioning: 'Useful game discovery.', priorityPages: [{ url: 'https://playbound.club/games', purpose: 'Discover games', keywords: ['games'] }], revision: 1, updatedByUserId: user._id, approvedByUserId: user._id, approvedAt: new Date() });
  mocks.chat.mockImplementation(async (input: { systemPrompt: string }) =>
    input.systemPrompt.startsWith('You check one run')
      ? { requestId: 'r', role: 'assistant', text: '{"verdict":"pass","notes":"Consistent and sourced."}', costMicros: 400 }
      : { requestId: 'w', role: 'assistant', text: GOOD, costMicros: 0 }
  );
  mocks.browser.mockResolvedValue({ url: 'https://directory.example.org/listing/playbound', title: 'PlayBound', text: 'Listing', note: 'Rendered', images: [], links: ['https://playbound.club/games'] });
});

async function proposed(design: JobDesign = DESIGN) {
  mocks.design.mockResolvedValue({ ok: true, design, costMicros: 1000, model: 'gpt-6-sol' });
  const created = await createJob(admin, { companyId, request: 'Research Deadlock and add it to the PlayBound catalog' });
  if (!created.ok) throw new Error(created.error);
  return created.job;
}

describe('work approved when it was given', () => {
  const give = async (design: JobDesign, viewer = admin) => {
    mocks.design.mockResolvedValue({ ok: true, design, costMicros: 1000, model: 'gpt-6-sol' });
    const created = await createJob(viewer, { companyId, request: 'Research Deadlock and add it to the PlayBound catalog', approve: 'review', background: true });
    if (!created.ok) throw new Error(created.error);
    await runDesign(viewer, created.job.id);
    return (await Job.findById(created.job.id).lean())!;
  };
  it('starts the first result as soon as the plan is ready, and uses the approval once', async () => {
    const job = await give(DESIGN);
    expect(job.status).not.toBe('proposed');
    expect(job.completion).toBe('review');
    expect(job.approvedUpFront).toBeUndefined();
    expect(await JobRun.countDocuments({ jobId: job._id, dryRun: true })).toBe(1);
    expect(job.events.map((e) => e.action)).toContain('approved');
  });
  it('still waits when the plan would deliver outside Nucleas', async () => {
    const job = await give({ ...DESIGN, delivery: { method: 'integration', detail: 'Adds a row to the sheet.', setupSteps: [] } });
    expect(job.status).toBe('proposed');
    expect(await JobRun.countDocuments({ jobId: job._id })).toBe(0);
  });
  it('asks first when only the person can answer, then starts from their answer', async () => {
    const asking = await give({ ...DESIGN, questions: [{ id: 'which', question: 'Which edition?', why: '', options: [{ id: 'pc', label: 'PC', detail: '' }] }] });
    expect(asking.status).toBe('needs_answers');
    mocks.design.mockResolvedValue({ ok: true, design: DESIGN, costMicros: 0, model: 'gpt-6-sol' });
    expect(await answerQuestions(admin, String(asking._id), { which: { option: 'pc' } })).toMatchObject({ ok: true });
    await runDesign(admin, String(asking._id));
    expect(await JobRun.countDocuments({ jobId: asking._id, dryRun: true })).toBe(1);
  });
  it('never lets someone who cannot approve work start it', async () => {
    const employeeId = new Types.ObjectId();
    await Client.updateOne({ _id: companyId }, { $set: { assignedToEmployeeIds: [employeeId] } });
    const job = await give(DESIGN, { ...member, employeeId: String(employeeId) });
    expect(job.status).toBe('proposed');
    expect(job.approvedUpFront).toBeUndefined();
  });
});

describe('ongoing job settings', () => {
  it('compares equal release periods and separates research progress from delivery', async () => {
    const job = await proposed();
    const release = new Date('2026-12-08T10:00:00Z');
    const end = new Date('2026-12-09T10:00:00Z');
    const base = { organizationId: org, jobId: job.id, companyId };
    await JobRun.insertMany([
      { ...base, startedAt: new Date('2026-12-07T10:00:00Z'), status: 'failed', costUnknown: true },
      { ...base, startedAt: new Date('2026-12-07T09:59:59Z'), status: 'failed' },
      { ...base, startedAt: release, status: 'completed', outcomeKind: 'research_progress', costMicros: 500 },
      { ...base, startedAt: release, status: 'completed', decidedByUserId: new Types.ObjectId(), costMicros: 200 },
      { ...base, startedAt: release, status: 'completed', dryRun: true },
    ]);
    await PublishDelivery.create({ ...base, itemId: new Types.ObjectId(), platform: 'facebook', mode: 'auto', status: 'posted', body: 'Published.', postedAt: release });
    const report = await workReliability(org, end, release);
    expect(report.rows.find(r => r.jobId === job.id)?.comparison).toMatchObject({
      before: { attempts: 1, failed: 1, unknownCosts: 1, posted: 0 },
      after: { attempts: 2, researchProgress: 1, completed: 1, accepted: 1, costMicros: 700, posted: 1 },
    });
  });
  it.each(['saved', 'rejected'] as const)('removes a %s opportunity from work views while retaining its decision and submission receipt', async status => {
    const job = await proposed({ ...DESIGN, skill: 'link_building' });
    const row = await LinkOpportunity.create({ organizationId: org, companyId, jobId: job.id, runId: new Types.ObjectId(), fingerprint: 'removal-test', opportunityUrl: 'https://directory.example/listing', status, values: {}, submission: { state: 'uncertain', key: 'keep-dedupe-key', receipt: { message: 'Earlier write unconfirmed' } } });
    expect(await removeLinkOpportunity(member, job.id, String(row._id))).toMatchObject({ ok: false, status: 403 });
    expect(await removeLinkOpportunity({ ...admin, organizationId: new Types.ObjectId() }, job.id, String(row._id))).toMatchObject({ ok: false, status: 404 });
    expect(await removeLinkOpportunity(admin, job.id, String(row._id))).toEqual({ ok: true });
    expect(await removeLinkOpportunity(admin, job.id, String(row._id))).toEqual({ ok: true });
    expect(await listLinkOpportunities(new Types.ObjectId(job.id), String(row._id))).toEqual([]);
    expect(await LinkOpportunity.findById(row._id).lean()).toMatchObject({ status, dismissedByUserId: new Types.ObjectId(admin.userId), submission: { state: 'uncertain', key: 'keep-dedupe-key', receipt: { message: 'Earlier write unconfirmed' } } });
    expect(await updateLinkOpportunity(admin, job.id, String(row._id), { status: 'approved' })).toMatchObject({ ok: false, status: 404 });
  });
  it('cannot remove an active listing or an opportunity being submitted', async () => {
    const job = await proposed({ ...DESIGN, skill: 'link_building' });
    for (const [index, state] of [{ status: 'live' }, { status: 'saved', submission: { state: 'submitting' } }].entries()) {
      const row = await LinkOpportunity.create({ organizationId: org, companyId, jobId: job.id, runId: new Types.ObjectId(), fingerprint: String(index), opportunityUrl: 'https://directory.example/listing', values: {}, ...state });
      expect(await removeLinkOpportunity(admin, job.id, String(row._id))).toMatchObject({ ok: false, status: 409 });
      expect((await LinkOpportunity.findById(row._id).lean())?.dismissedAt).toBeUndefined();
    }
    expect(await publishingAction(member, job.id, 'remove_post', { deliveryId: String(new Types.ObjectId()) })).toMatchObject({ ok: false, status: 403 });
  });
  it('requires a connected submission identity at setup and allows managers to change it later', async () => {
    const config = { projectId, schedule: { kind: 'daily' } };
    expect(await createTemplateJob(admin, { companyId, template: 'link_building', config })).toMatchObject({ ok: false, status: 400, error: expect.stringContaining('submission email') });
    const created = await createTemplateJob(admin, { companyId, template: 'link_building', config: { ...config, submissionContact } });
    if (!created.ok) throw Error(created.error);
    expect(created.job.submissionContact).toEqual(submissionContact);
    const nextContact = { ...submissionContact, email: 'new-listings@playbound.club' };
    expect(await setLinkBuildingSettings(member, created.job.id, { submissionContact: nextContact })).toMatchObject({ ok: false, status: 403 });
    expect(await setLinkBuildingSettings(admin, created.job.id, { submissionContact: nextContact })).toMatchObject({ ok: true, job: { submissionContact: nextContact } });
    expect((await getJob(admin, created.job.id))?.submissionContact).toEqual(nextContact);
    expect(JSON.stringify(await getJob(admin, created.job.id))).not.toContain('synthetic-only-token');
    await WatchMailbox.updateOne({ _id: mailboxId }, { $set: { status: 'needs_reauth' } });
    expect(await setLinkBuildingSettings(admin, created.job.id, { submissionContact })).toMatchObject({ ok: false, status: 400, error: expect.stringContaining('Reconnect') });
    expect((await getJob(admin, created.job.id))?.submissionContact).toEqual(nextContact);
  });
  it('saves link cost and submission policies independently, preserving defaults and requiring management access', async () => {
    const record = await Job.create({ organizationId: org, companyId: new Types.ObjectId(companyId), createdByUserId: new Types.ObjectId(admin.userId), request: 'Find relevant listings', status: 'active', design: { ...DESIGN, skill: 'link_building' } });
    expect((await getJob(admin, String(record._id)))?.linkBuilding).toEqual({ submission: 'manual', listings: 'free_only', review: 'needed' });
    expect(await setLinkBuildingSettings(member, String(record._id), { listings: 'include_paid' })).toMatchObject({ ok: false, status: 403 });
    expect(await setLinkBuildingSettings(admin, String(record._id), { listings: 'include_paid' })).toMatchObject({ ok: true, job: { linkBuilding: { submission: 'manual', listings: 'include_paid' } } });
    expect(await setLinkBuildingSettings(admin, String(record._id), { submission: 'automatic' })).toMatchObject({ ok: true, job: { linkBuilding: { submission: 'automatic', listings: 'include_paid' } } });
    expect((await Job.findById(record._id).lean())?.linkBuilding?.enabledAt).toBeInstanceOf(Date);
    expect(await setLinkBuildingSettings(admin, String(record._id), { submission: 'pay_any_price' })).toMatchObject({ ok: false, status: 400 });
    await setLinkBuildingSettings(admin, String(record._id), { submission: 'manual' });
    expect((await Job.findById(record._id).lean())?.linkBuilding?.enabledAt).toBeUndefined();
  });
  it('retains deep review when an ongoing responsibility compiles to a one-time research job', async () => {
    const job = await proposed();
    const responsibilityId = new Types.ObjectId();
    await WorkBudget.create({ organizationId: org, responsibilityId, jobId: job.id, limitMicros: 2e6 });
    await Job.updateOne({ _id: job.id }, { $set: {
      status: 'designing', responsibilityId,
      workAgreement: { mode: 'once', outcome: 'Improve this page with supported analysis.', standard: 'Every claim must have supporting evidence.', gates: ['Check original release notes.'], targets: ['https://playbound.club/games/deadlock'] },
    } });
    await runDesign(admin, job.id);
    const saved = await Job.findById(job.id).lean();
    expect(saved?.design).toMatchObject({ category: 'data', quality: 'in_depth', schedule: { kind: 'once' }, recommendedCompletion: 'review', delivery: { method: 'nucleas' } });
    expect(saved?.design.instructions).toContain('Required check: Check original release notes.');
  });
  it('rejects another run before creating it when the responsibility target allowance was closed', async () => {
    const job = await proposed();
    await WorkBudget.create({ organizationId: org, responsibilityId: new Types.ObjectId(), jobId: job.id, limitMicros: 2e6, closedAt: new Date() });
    const approved = await approveJob(admin, job.id, { completion: 'review' });
    expect(approved).toMatchObject({ ok: false, status: 409, error: expect.stringContaining('reopen the target') });
    await Job.updateOne({ _id: job.id }, { $set: { status: 'ready' } });
    expect(await runNow(admin, job.id)).toMatchObject({ ok: false, status: 409 });
    expect(await JobRun.countDocuments({ jobId: job.id })).toBe(0);
  });
  it('opens an older review from a notification without reading a different job’s run',async()=>{
    const job=await proposed();
    const runs=await JobRun.insertMany(Array.from({length:25},(_,i)=>({organizationId:org,companyId,jobId:job.id,status:'needs_review',startedAt:new Date(),createdAt:new Date(100000+i*1000)})));
    const id=String(runs[0]._id);
    expect((await getJob(admin,job.id))!.runs.some(r=>r.id===id)).toBe(false);
    const focused = (await getJob(admin,job.id,id))!;
    expect(focused.runs.some(r => r.id === id)).toBe(true);
    expect(focused.runs[0].id).toBe(String(runs[24]._id));
    const foreign=await JobRun.create({organizationId:org,companyId,jobId:new Types.ObjectId(),status:'needs_review',startedAt:new Date()});
    expect((await getJob(admin,job.id,String(foreign._id)))!.runs.some(r=>r.id===String(foreign._id))).toBe(false);
    expect(await getJob({...admin,organizationId:new Types.ObjectId()},job.id,id)).toBeNull();
  });
  it('keeps a due schedule when creating its run fails', async () => {
    const job = await proposed({ ...DESIGN, schedule: { kind: 'daily', time: '09:00', timezone: 'UTC' } });
    const due = new Date('2026-11-09T09:00:00Z');
    await Job.updateOne({ _id: job.id }, { $set: { status: 'active', nextRunAt: due } });
    const create = vi.spyOn(JobRun, 'create').mockRejectedValueOnce(new Error('Simulated storage failure'));
    try { await expect(claimDueJobRuns(new Date('2026-11-09T09:01:00Z'))).rejects.toThrow('Simulated storage failure'); }
    finally { create.mockRestore(); }
    expect((await Job.findById(job.id).lean())?.nextRunAt).toEqual(due);
    expect(await JobRun.countDocuments({ jobId: job.id })).toBe(0);
    expect(await claimDueJobRuns(new Date('2026-11-09T09:02:00Z'))).toHaveLength(1);
  });

  it('runs nothing for an archived company until it is restored', async () => {
    const job = await proposed({ ...DESIGN, schedule: { kind: 'daily', time: '09:00', timezone: 'UTC' } });
    await Job.updateOne({ _id: job.id }, { $set: { status: 'active', nextRunAt: new Date('2026-11-09T09:00:00Z') } });
    expect(await setCompanyArchived(member, companyId, true)).toMatchObject({ ok: false, status: 403 });
    expect(await setCompanyArchived(admin, companyId, true)).toMatchObject({ ok: true });
    expect(await claimDueJobRuns(new Date('2026-11-09T09:01:00Z'))).toHaveLength(0);
    expect(await listJobs(admin)).toHaveLength(0);
    expect(await setCompanyArchived(admin, companyId, false)).toMatchObject({ ok: true });
    expect(await claimDueJobRuns(new Date('2026-11-09T09:02:00Z'))).toHaveLength(1);
  });

  it('posting a Spotlight sample enables its recurring schedule and completes review', async () => {
    const job = await proposed({ ...DESIGN, skill: 'signature_outreach', schedule: { kind: 'weekly', weekday: 1, time: '09:00', timezone: 'America/Chicago' } });
    await Job.updateOne({ _id: job.id }, { $set: { status: 'testing' } });
    const run = await JobRun.create({ organizationId: org, companyId, jobId: job.id, dryRun: true, status: 'needs_review', startedAt: new Date(), output: { records: [{ values: { prospect_domain: 'transistor.fm' }, sources: [] }], summary: '', gaps: [] } });
    const item = await PublishItem.create({ organizationId: org, companyId, jobId: job.id, key: 'signature:transistor.fm', status: 'processed' });
    const delivery = await PublishDelivery.create({ organizationId: org, companyId, jobId: job.id, itemId: item._id, platform: 'bluesky', mode: 'manual', status: 'ready', body: 'Signature concept' });
    expect(await publishingAction(admin, job.id, 'mark_posted', { deliveryId: String(delivery._id) })).toMatchObject({ ok: true });
    expect(await JobRun.findById(run._id).lean()).toMatchObject({ status: 'completed' });
    const updated = await Job.findById(job.id).lean();
    expect(updated?.status).toBe('ready');
    expect(updated?.nextRunAt?.getTime()).toBeGreaterThan(Date.now());
    await Job.updateOne({ _id: job.id }, { $set: { status: 'paused' } });
    expect(await publishingAction(admin, job.id, 'mark_posted', { deliveryId: String(delivery._id) })).toMatchObject({ ok: true });
    expect((await Job.findById(job.id).lean())?.status).toBe('paused');
  });
});

describe('completed job visibility', () => {
  it('hides completed jobs at three days, keeps active jobs and preserves history access', async () => {
    const now = Date.now();
    const cutoff = now - 3 * 86_400_000;
    const make = (title: string, extra: Record<string, unknown>) => Job.create({ organizationId: org, companyId, createdByUserId: admin.userId, request: title, design: { ...DESIGN, title }, status: 'done', ...extra });
    const [recent, boundary, old, legacy, active] = await Promise.all([
      make('Recent completion', { completedAt: new Date(cutoff + 1) }),
      make('Exactly three days', { completedAt: new Date(cutoff) }),
      make('Older completion', { completedAt: new Date(cutoff - 1) }),
      make('Legacy completion edited today', { events: [{ action: 'dry_run_accepted', at: new Date(cutoff - 1) }] }),
      make('Recurring job', { status: 'ready', completedAt: new Date(cutoff - 1) }),
    ]);
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now);
    try {
      expect((await listJobs(admin)).map((j) => j.id).sort()).toEqual([String(recent._id), String(active._id)].sort());
      expect((await listJobs(admin, { includeClosed: true })).map((j) => j.id)).toEqual(expect.arrayContaining([String(boundary._id), String(old._id), String(legacy._id)]));
      expect(await getJob(admin, String(old._id))).toMatchObject({ status: 'done' });
    } finally {
      clock.mockRestore();
    }
  });
});

describe('designing', () => {
  it('persists generated Voice as a draft, then uses only approved company-scoped personas', async () => {
    const created = await createTemplateJob(admin, { companyId, template: 'brand_voice', config: {} });
    expect(created).toMatchObject({ ok: true, job: { design: { skill: 'brand_voice' }, projectId: null, level: 'high' } });
    if (!created.ok) throw new Error(created.error);
    const run = await JobRun.create({ organizationId: org, companyId, jobId: created.job.id, startedAt: new Date(), status: 'needs_review', dryRun: true,
      output: { records: [{ values: { brand_profile: { positioning: { primary: 'Game discovery with practical advice.' }, audienceRelationship: { style: 'Fellow players' }, rhetoricalPatterns: ['Open with the game and a concrete reason to play.'] } }, sources: ['https://playbound.club/'] }], summary: 'Brand persona', gaps: [] },
    });
    expect(await decideRun(admin, created.job.id, String(run._id), 'accept')).toMatchObject({ ok: true });
    expect(await Job.findById(created.job.id).lean()).toMatchObject({ status: 'done' });
    const voice = await getBrandVoice(admin, companyId);
    expect(voice).toMatchObject({ status: 'draft', revision: 1 });
    expect(voice?.persona).toContain('Fellow players');
    expect(await brandVoiceContext(org, new Types.ObjectId(companyId))).toBe('');
    expect(await updateBrandVoice(member, companyId, { ...voice, status: 'approved' })).toMatchObject({ ok: false, status: 403 });
    expect(await updateBrandVoice(admin, companyId, { ...voice, status: 'approved' })).toMatchObject({ ok: true, voice: { status: 'approved', revision: 2 } });
    expect(await brandVoiceContext(org, new Types.ObjectId(companyId))).toContain('Fellow players');
    const history = await artifactHistory(admin, companyId, 'brand_voice');
    expect(history?.versions).toHaveLength(0); // Approval alone does not create different content.
    expect(await artifactHistory({ ...admin, organizationId: new Types.ObjectId() }, companyId, 'brand_voice')).toBeNull();
    expect(await brandVoiceContext(new Types.ObjectId(), new Types.ObjectId(companyId))).toBe('');
    expect(await getBrandVoice({ ...admin, organizationId: new Types.ObjectId() }, companyId)).toBeNull();
    expect(await updateBrandVoice(admin, companyId, { ...voice, status: 'draft' })).toMatchObject({ ok: false, status: 409 });
  });

  it('keeps malformed Voice results reviewable instead of accepting them', async () => {
    const created = await createTemplateJob(admin, { companyId, template: 'brand_voice', config: {} });
    if (!created.ok) throw new Error(created.error);
    const run = await JobRun.create({ organizationId: org, companyId, jobId: created.job.id, startedAt: new Date(), status: 'needs_review', output: { records: [{ values: { brand_profile: '{}' }, sources: [] }] } });
    expect(await decideRun(admin, created.job.id, String(run._id), 'accept')).toMatchObject({ ok: false, status: 400 });
    expect(await JobRun.findById(run._id).lean()).toMatchObject({ status: 'needs_review' });
    expect(await getBrandVoice(admin, companyId)).toBeNull();
  });

  it('creates a company Marketing Plan job without requiring a project selection', async () => {
    const created = await createTemplateJob(admin, { companyId, template: 'marketing_plan', config: { companyName: 'Playbound.club' } });
    expect(created).toMatchObject({ ok: true, job: { companyId, projectId: null, status: 'proposed', design: { skill: 'marketing_plan', title: 'Marketing plan · Playbound.club' } } });
  });

  it('rejects a saved draft without creating work or requiring editable fields', async () => {
    await updateMarketingPlan(admin, companyId, { status: 'draft', summary: 'Draft offering', audience: 'Audience' });
    expect(await updateMarketingPlan(admin, companyId, { status: 'rejected', proposeWork: true })).toMatchObject({ ok: true, plan: { status: 'rejected', summary: 'Draft offering', revision: 2 } });
    expect(await Job.countDocuments({ companyId })).toBe(0);
    expect(await MarketingPlan.countDocuments({ companyId, status: 'draft' })).toBe(0);
    expect(await updateMarketingPlan(admin, companyId, { status: 'rejected' })).toMatchObject({ ok: false, status: 400 });
    await updateMarketingPlan(admin, companyId, { status: 'approved', summary: 'Approved offering', audience: 'Audience' });
    expect(await updateMarketingPlan(admin, companyId, { status: 'rejected' })).toMatchObject({ ok: false, status: 400 });
  });

  it('saves approved strategy without creating work or reviving deleted jobs', async () => {
    const original = await updateMarketingPlan(admin, companyId, { status: 'approved', summary: 'Original offering', audience: 'Our audience' });
    expect(original.ok).toBe(true);
    expect(await Job.countDocuments({ companyId })).toBe(0);
    const archived = await Job.create({ organizationId: org, companyId, createdByUserId: admin.userId, status: 'archived', request: 'Old social work', design: { ...DESIGN, skill: 'social_media' } });
    const active = await Job.create({ organizationId: org, companyId, createdByUserId: admin.userId, status: 'active', request: 'Current work', design: DESIGN, nextRunAt: new Date('2030-01-01') });
    const before = await Job.findById(active._id).lean();
    expect(await updateMarketingPlan(admin, companyId, { status: 'approved', summary: 'Updated offering', audience: 'Updated audience' })).toMatchObject({ ok: true, plan: { status: 'approved', revision: 2 } });
    expect(await Job.countDocuments({ companyId })).toBe(2);
    expect(await Job.findById(active._id).lean()).toEqual(before);
    expect(await Job.findById(archived._id).lean()).toMatchObject({ status: 'archived' });
  });

  it('creates proposed execution jobs only when explicitly requested with approval', async () => {
    const saved = await updateMarketingPlan(admin, companyId, {
      status: 'approved', proposeWork: true, summary: 'A game discovery and server hosting property.', audience: 'PC players and gaming communities.', goals: ['Grow qualified discovery'], positioning: 'Practical game discovery.', messagingPillars: ['Find games worth playing'],
      primaryTopics: ['multiplayer games'], competitors: ['example.com'], excludedTopics: ['education'], geographicTargets: ['United States'], priorityPages: [{ url: 'https://playbound.club/games', purpose: 'Game discovery', keywords: ['multiplayer games'] }], seoStrategy: 'Build topic authority around game discovery.',
      aiCitationStrategy: 'Publish source-worthy game facts.', aiTargetQuestions: ['What free multiplayer game should I play?'], aiSourceTargets: ['Gaming publications'], socialStrategy: 'Share useful discoveries.', socialPlatforms: ['LinkedIn'], socialContentPillars: ['Game discoveries'], socialCadence: 'One daily post.', kpis: ['Organic clicks'], notes: '',
    });
    expect(saved).toMatchObject({ ok: true, plan: { status: 'approved' } });
    const generated = await Job.find({ organizationId: org, companyId, 'design.skill': { $in: ['link_building', 'social_media', 'ai_citations'] } }).lean();
    expect(generated.map((job) => job.design.skill).sort()).toEqual(['ai_citations', 'link_building', 'social_media']);
    expect(generated.every((job) => job.status === 'proposed')).toBe(true);
    if (!saved.ok) throw new Error(saved.error);
    await updateMarketingPlan(admin, companyId, { ...saved.plan, summary: 'Updated company strategy.', status: 'draft' });
    const history = await artifactHistory(admin, companyId, 'marketing_plan');
    expect(history?.versions[0].text).toContain('A game discovery and server hosting property.');
    expect(history?.current?.text).toContain('Updated company strategy.');
    const updated = await updateMarketingPlan(admin, companyId, { ...saved.plan, summary: 'Updated company strategy.', status: 'approved' });
    expect(updated.ok).toBe(true);
    const afterApproval = await artifactHistory(admin, companyId, 'marketing_plan');
    expect(afterApproval?.versions).toHaveLength(1);
    expect(afterApproval?.versions[0].text).toContain('A game discovery and server hosting property.');
  });

  it('configures at most one open link-building skill per property', async () => {
    const config = { projectId, submissionContact, schedule: { kind: 'daily', time: '09:00', timezone: 'America/Chicago' }, recordsPerRun: 1, country: 'United States', language: 'English', exclusions: '' };
    const first = await createTemplateJob(admin, { companyId, template: 'link_building', config });
    const duplicate = await createTemplateJob(admin, { companyId, template: 'link_building', config });

    expect(first).toMatchObject({ ok: true, job: { status: 'proposed', design: { skill: 'link_building' } } });
    expect(duplicate).toMatchObject({ ok: false, status: 409 });
  });

  it('persists Free Orchestrated jobs', async () => {
    mocks.design.mockResolvedValue({ ok: true, design: DESIGN, costMicros: 0, model: 'Rogly/model' });
    const created = await createJob(admin, { companyId, request: 'Research Deadlock and update the catalog', level: 'free' });

    expect(created).toMatchObject({ ok: true, job: { status: 'proposed', level: 'free' } });
    expect(await Job.findById(created.ok ? created.job.id : null).lean()).toMatchObject({ level: 'free' });
  });

  it('asks its questions, then finishes the design with the answers', async () => {
    mocks.design.mockResolvedValueOnce({ ok: true, design: { ...DESIGN, questions: [QUESTION] }, costMicros: 1000, model: 'm' });
    const created = await createJob(admin, { companyId, request: 'Research Deadlock and add it to the PlayBound catalog' });
    if (!created.ok) throw new Error(created.error);
    expect(created.job).toMatchObject({ status: 'needs_answers', design: { questions: [{ id: 'destination' }] } });

    expect(await answerQuestions(admin, created.job.id, { destination: { option: 'manual', text: 'I will paste them in' } })).toMatchObject({ ok: true, job: { status: 'designing' } });
    mocks.design.mockResolvedValueOnce({ ok: true, design: { ...DESIGN, delivery: { method: 'handoff', detail: 'Checklist', setupSteps: [] } }, costMicros: 800, model: 'm' });
    await runDesign(admin, created.job.id);
    expect(mocks.design.mock.calls[1][1]).toMatchObject({ answers: { destination: { option: 'manual', text: 'I will paste them in' } }, previous: { questions: [{ id: 'destination' }] } });
    expect(await getJob(admin, created.job.id)).toMatchObject({ status: 'proposed', deliveryLabel: 'Handed to a person to apply' });
  });

  it('resumes a blocked plan once on the original work', async () => {
    mocks.design.mockResolvedValueOnce({ ok: false, error: 'Output limit', costMicros: 100 });
    const created = await createJob(admin, { companyId, request: 'Research Deadlock and add it to the catalog' });
    if (!created.ok) throw Error(created.error);
    const id = created.job.id;
    const retries = await Promise.all([retryDesign(admin, id), retryDesign(admin, id)]);
    expect(retries.filter(result => result.ok)).toHaveLength(1);
    expect(await getJob(admin, id)).toMatchObject({ status: 'designing', error: null });
    mocks.design.mockResolvedValueOnce({ ok: true, design: DESIGN, costMicros: 80, model: 'm' });
    await runDesign(admin, id);
    expect(await getJob(admin, id)).toMatchObject({ id, status: 'proposed', runs: [] });
  });

  it('claims a delayed provider recovery only once and clears the private draft on success', async () => {
    vi.stubEnv('NUCLEAS_RELIABILITY_PLANNING', companyId);
    try {
      const checkpoint = {key:'scope', draft:'{"title":"saved part"}', savedAt:new Date()};
      mocks.design.mockImplementationOnce(async (_,input) => {
        await input.saveCheckpoint(checkpoint);
        return {ok:false,error:'Provider HTTP 429',costMicros:9};
      });
      const created=await createJob(admin,{ companyId, request:'Prepare a catalog research plan' });
      if(!created.ok)throw Error(created.error);
      expect(created.job).toMatchObject({status:'designing',waitingForPlanBudget:false,planRetryAt:expect.any(String)});
      expect(JSON.stringify(created.job)).not.toContain('saved part');
      expect((await Job.findById(created.job.id).lean())?.planningCheckpoint).toBeUndefined();
      await resumeBudgetWaitingPlan();
      expect(mocks.design).toHaveBeenCalledTimes(1);
      mocks.design.mockResolvedValueOnce({ok:true,design:DESIGN,model:'planner',costMicros:10});
      const next=new Date(Date.now()+16*60000);
      await Promise.all([resumeBudgetWaitingPlan(next),resumeBudgetWaitingPlan(next)]);
      expect(mocks.design).toHaveBeenCalledTimes(2);
      expect(mocks.design.mock.calls[1][1].checkpoint).toEqual(checkpoint);
      const saved=await Job.findById(created.job.id).select('+planningCheckpoint').lean();
      expect(saved?.status).toBe('proposed');
      expect(saved?.planningCheckpoint).toBeUndefined();
    } finally { vi.unstubAllEnvs(); }
  });

  it('keeps an unsent budget-blocked plan and atomically resumes its original request', async () => {
    mocks.design.mockResolvedValueOnce({ ok: false, error: 'AI budget cannot reserve $2.00: $1.14 available', costMicros: 0 });
    const created = await createJob(admin, { companyId, request: 'Plan the PlayBound catalog research' });
    if (!created.ok) throw Error(created.error);
    expect(created.job).toMatchObject({ waitingForPlanBudget: true, status: 'designing', error: null });
    const later = new Date(Date.now() + 3600000);
    await sweepJobs(later);
    mocks.design.mockResolvedValueOnce({ ok: true, design: DESIGN, model: 'planner', costMicros: 10 });
    await Promise.all([resumeBudgetWaitingPlan(later), resumeBudgetWaitingPlan(later)]);
    expect(mocks.design).toHaveBeenCalledTimes(2);
    expect(await getJob(admin, created.job.id)).toMatchObject({ status: 'proposed', waitingForPlanBudget: false });
  });

  it('records a failed design instead of leaving it hanging', async () => {
    mocks.design.mockResolvedValue({ ok: false, error: 'No model is available for designing jobs.', costMicros: 0 });
    const created = await createJob(admin, { companyId, request: 'Research Deadlock and add it to the catalog' });
    expect(created.ok && created.job).toMatchObject({ status: 'failed', error: 'No model is available for designing jobs.' });
  });
});

beforeEach(() => {
  research.gaps.mockReset();
  research.gaps.mockResolvedValue({ requestId: 'gaps', role: 'assistant', text: '{"complete":true}', costMicros: 0 });
  research.pages.mockReset();
  research.pages.mockImplementation(async (urls: string[]) => urls.map((url) => ({ url, status: 'opened', title: 'Page', text: 'Page text' })));
});

describe('the research standard in a run', () => {
  const run = async () => {
    const job = await proposed();
    const approved = await approveJob(admin, job.id, { completion: 'review' });
    await executeJobRun(approved.dryRunId!);
    return JobRun.findById(approved.dryRunId).lean();
  };
  const reviewOrWork = (work: () => unknown, reviews: { userText: string }[] = []) => async (input: { systemPrompt: string; userText: string }) => {
    if (input.systemPrompt.startsWith('You check one run')) {
      reviews.push(input);
      return { requestId: 'review', role: 'assistant', text: '{"verdict":"pass","notes":"Sourced."}', costMicros: 0 };
    }
    return work();
  };

  it('opens every link, tells the reviewer what it found, and drops sources that do not exist', async () => {
    const reviews: { userText: string }[] = [];
    research.pages.mockImplementation(async (urls: string[]) => urls.map((url) => ({ url, status: url.includes('gone') ? 'gone' : 'opened', title: 'Page', text: 'Excerpt of the page' })));
    const parsed = JSON.parse(GOOD) as { records: { sources: string[] }[] };
    parsed.records[0]!.sources.push('https://gone-page.com/review');
    mocks.chat.mockImplementation(reviewOrWork(() => ({ requestId: 'work', role: 'assistant', text: JSON.stringify(parsed), costMicros: 0, toolsUsed: ['web_fetch'] }), reviews));
    const saved = await run();
    expect(saved?.output?.records[0]?.sources).not.toContain('https://gone-page.com/review');
    expect(saved?.output?.gaps.join(' ')).toContain('https://gone-page.com/review');
    expect(reviews.at(-1)?.userText).toContain('# Pages Nucleas opened itself');
    expect(reviews.at(-1)?.userText).toContain('GONE https://gone-page.com/review');
    expect(saved?.modelPath?.some((step: { note?: string }) => step.note === 'Opened the pages in code')).toBe(true);
  });

  it('follows up on what is missing, and keeps a better result', async () => {
    const better = JSON.parse(GOOD) as { summary: string };
    better.summary = 'Followed up and found more';
    research.gaps.mockResolvedValueOnce({ requestId: 'gaps', role: 'assistant', text: '{"complete":false,"note":"more evidence","missing":[{"task":"Open the release notes page"}]}', costMicros: 0 });
    const prompts: string[] = [];
    mocks.chat.mockImplementation(async (input: { systemPrompt: string; userText: string }) => {
      if (input.systemPrompt.startsWith('You check one run')) return { requestId: 'review', role: 'assistant', text: '{"verdict":"pass","notes":"Sourced."}', costMicros: 0 };
      prompts.push(input.userText);
      return { requestId: 'work', role: 'assistant', text: input.userText.includes('Follow up on this gap') ? JSON.stringify(better) : GOOD, costMicros: 0, toolsUsed: ['web_fetch'] };
    });
    const saved = await run();
    expect(prompts.some((prompt) => prompt.includes('Open the release notes page'))).toBe(true);
    expect(saved?.output?.summary).toBe('Followed up and found more');
    expect(research.gaps).toHaveBeenCalledTimes(2);
    expect(saved?.modelPath?.some((step: { note?: string; outcome?: string }) => step.note === 'Check what is still missing' && step.outcome?.includes('more evidence'))).toBe(true);
    expect(saved?.modelPath?.some((step: { note?: string }) => step.note === 'Follow up on a gap')).toBe(true);
  });

  it('keeps what it has when a follow-up opened nothing', async () => {
    const worse = JSON.parse(GOOD) as { summary: string };
    worse.summary = 'A guess from memory';
    research.gaps.mockResolvedValueOnce({ requestId: 'gaps', role: 'assistant', text: '{"complete":false,"missing":[{"task":"Open the release notes page"}]}', costMicros: 0 });
    mocks.chat.mockImplementation(async (input: { systemPrompt: string; userText: string }) => {
      if (input.systemPrompt.startsWith('You check one run')) return { requestId: 'review', role: 'assistant', text: '{"verdict":"pass","notes":"Sourced."}', costMicros: 0 };
      const following = input.userText.includes('Follow up on this gap');
      return { requestId: 'work', role: 'assistant', text: following ? JSON.stringify(worse) : GOOD, costMicros: 0, toolsUsed: following ? [] : ['web_fetch'] };
    });
    const saved = await run();
    expect(saved?.output?.summary).not.toBe('A guess from memory');
  });

  it('goes ahead when a gap check cannot be read', async () => {
    research.gaps.mockResolvedValue({ requestId: 'gaps', role: 'assistant', text: 'not json', costMicros: 0 });
    mocks.chat.mockImplementation(reviewOrWork(() => ({ requestId: 'work', role: 'assistant', text: GOOD, costMicros: 0, toolsUsed: ['web_fetch'] })));
    const saved = await run();
    expect(saved?.status).toBe('needs_review');
    expect(research.gaps).toHaveBeenCalledTimes(1);
  });
});

describe('approving and the dry run', () => {
  it.each(['unavailable', 'invalid_response'] as const)('reroutes a free dry run after %s to another eligible free model', async (failureCategory) => {
    const qwen = { profileId: 'w'.repeat(24), model: 'Qwen/Qwen2.5-Coder-14B-Instruct-AWQ', free: true, label: 'Rogly' };
    const gemma = { profileId: 'w'.repeat(24), model: 'google/gemma-4-12B-it-qat-w4a16-ct', free: true, label: 'Rogly' };
    mocks.models.mockResolvedValue([qwen, gemma]);
    mocks.select.mockImplementation(async (_org: string, need: string, _level: string, options?: { models?: { model: string }[] }) => ({
      primary: need === 'review'
        ? { profileId: 'r'.repeat(24), model: 'gpt-6-sol', free: false, label: 'OpenAI' }
        : options?.models?.length === 1 && options.models[0].model === gemma.model ? gemma : qwen,
      fallback: null,
    }));
    mocks.chat.mockImplementation(async (input: { systemPrompt: string; model: string }) => {
      if (input.systemPrompt.startsWith('You check one run')) return { requestId: 'review', role: 'assistant', text: '{"verdict":"pass","notes":"Sourced."}', costMicros: 0 };
      if (input.model === qwen.model) return { requestId: 'failure', role: 'status', text: failureCategory === 'unavailable' ? 'The upstream model gateway timed out.' : 'The model provider returned an unexpected response format.', failureCategory, debugHint: failureCategory === 'unavailable' ? 'httpStatus=504' : 'kind=schema', costMicros: 0 };
      return { requestId: 'work', role: 'assistant', text: GOOD, costMicros: 0 };
    });

    const job = await proposed();
    await Job.updateOne({ _id: job.id }, { $set: { level: 'free' } });
    const approved = await approveJob(admin, job.id, { completion: 'review' });
    await executeJobRun(approved.dryRunId!);

    const run = await JobRun.findById(approved.dryRunId).lean();
    expect(run).toMatchObject({ status: 'needs_review', models: [qwen.model, gemma.model, qwen.model, 'gpt-6-sol'] });
    expect(mocks.models).toHaveBeenLastCalledWith({ force: failureCategory === 'unavailable' });
  });

  it('reroutes HTTP 402 to another credential, preferring direct OpenAI', async () => {
    const router = { profileId: 'a'.repeat(24), model: 'router-model', free: false, label: 'OpenRouter', provider: 'openrouter' };
    const sibling = { ...router, model: 'router-sibling' };
    const openai = { profileId: 'b'.repeat(24), model: 'openai-model', free: false, label: 'OpenAI', provider: 'openai' };
    mocks.models.mockResolvedValue([router, sibling, openai]);
    mocks.select.mockImplementation(async (_org: string, _need: string, _level: string, options?: { models?: { model: string }[] }) => ({ primary: options?.models?.length === 1 && options.models[0].model === openai.model ? openai : router, fallback: null }));
    mocks.chat.mockImplementation(async (input: { systemPrompt: string; model: string }) => {
      if (input.systemPrompt.startsWith('You check one run')) return { requestId: 'review', role: 'assistant', text: '{"verdict":"pass","notes":"Sourced."}', costMicros: 0 };
      if (input.model === router.model) return { requestId: 'credits', role: 'status', text: 'OpenRouter returned HTTP 402: This request requires more credits, or fewer max_tokens.', debugHint: 'httpStatus=402', costMicros: 0 };
      return { requestId: 'work', role: 'assistant', text: GOOD, costMicros: 0 };
    });
    const job = await proposed();
    const approved = await approveJob(admin, job.id, { completion: 'review' });
    await executeJobRun(approved.dryRunId!);
    expect(await JobRun.findById(approved.dryRunId).lean()).toMatchObject({ status: 'needs_review', models: [router.model, openai.model, openai.model, openai.model] });
    expect(mocks.chat.mock.calls.some(([input]) => input.model === sibling.model)).toBe(false);
  });

  it('continues past consecutive exhausted credentials in work and review', async () => {
    const google = { profileId: 'a'.repeat(24), model: 'google-model', free: false, label: 'Google', provider: 'google' };
    const emptyOpenai = { profileId: 'b'.repeat(24), model: 'empty-openai', free: false, label: 'OpenAI empty', provider: 'openai' };
    const working = { profileId: 'c'.repeat(24), model: 'working-openai', free: false, label: 'OpenAI working', provider: 'openai' };
    const reviewer = { profileId: 'd'.repeat(24), model: 'empty-reviewer', free: false, label: 'Review', provider: 'openrouter' };
    mocks.models.mockResolvedValue([google, emptyOpenai, working, reviewer]);
    mocks.select.mockImplementation(async (_org: string, need: string, _level: string, options?: { models?: { model: string }[] }) => ({ primary: options?.models && options.models.length < 4 ? options.models[0] ?? null : need === 'review' ? reviewer : google, fallback: null }));
    mocks.chat.mockImplementation(async (input: { systemPrompt: string; model: string }) => {
      if (input.model !== working.model) return { requestId: 'credits', role: 'status', text: 'Provider returned HTTP 402: credits depleted.', costMicros: 0 };
      return { requestId: 'success', role: 'assistant', text: input.systemPrompt.startsWith('You check one run') ? '{"verdict":"pass","notes":"Sourced."}' : GOOD, costMicros: 0 };
    });
    const job = await proposed();
    const approved = await approveJob(admin, job.id, { completion: 'review' });
    await executeJobRun(approved.dryRunId!);
    expect(await JobRun.findById(approved.dryRunId).lean()).toMatchObject({ status: 'needs_review', models: [google.model, emptyOpenai.model, working.model, working.model, reviewer.model, working.model], review: { verdict: 'pass' } });
  });

  it('caps failing review calls and keeps the missing review visible', async () => {
    const pool = Array.from({ length: 12 }, (_, i) => ({ profileId: 'a'.repeat(24), model: `candidate-${i}`, free: false, label: 'Provider', provider: 'openai' }));
    mocks.models.mockResolvedValue(pool);
    mocks.select.mockImplementation(async (_org: string, _need: string, _level: string, options?: { models?: typeof pool }) => ({ primary: options?.models?.[0] ?? null, fallback: null }));
    mocks.chat.mockImplementation(async (input: { systemPrompt: string }) => input.systemPrompt.startsWith('You check one run')
      ? { requestId: 'error', role: 'status', text: 'HTTP 503: provider unavailable', costMicros: null }
      : { requestId: 'work', role: 'assistant', text: GOOD, costMicros: 0 });
    const job = await proposed();
    const approved = await approveJob(admin, job.id, { completion: 'review' });
    await executeJobRun(approved.dryRunId!);
    const run = await JobRun.findById(approved.dryRunId).lean();
    expect(mocks.chat.mock.calls.filter(([input]) => input.systemPrompt.startsWith('You check one run'))).toHaveLength(3);
    expect(run).toMatchObject({ status: 'needs_review', issues: expect.arrayContaining([expect.objectContaining({ field: 'review' })]) });
    expect((run?.modelPath as { error?: string }[]).filter((step) => step.error)).toHaveLength(3);
  });

  it('rolls back approval when creating the dry run fails', async () => {
    const job = await proposed();
    const create = vi.spyOn(JobRun, 'create').mockRejectedValueOnce(new Error('Connection interrupted'));
    try {
      await expect(approveJob(admin, job.id, { completion: 'review' })).rejects.toThrow('Connection interrupted');
    } finally { create.mockRestore(); }
    expect(await Job.findById(job.id).lean()).toMatchObject({ status: 'proposed' });
    expect(await JobRun.countDocuments({ jobId: job.id })).toBe(0);
    expect(await approveJob(admin, job.id, { completion: 'review' })).toMatchObject({ ok: true, dryRunId: expect.any(String) });
    expect(await JobRun.countDocuments({ jobId: job.id })).toBe(1);
  });

  it('skips a gateway-wide outage and stops at a shared budget refusal', async () => {
    const free = { profileId: 'a'.repeat(24), model: 'free-a', free: true, label: 'Rogly', provider: 'custom' };
    const sibling = { ...free, model: 'free-b' };
    const paid = { profileId: 'b'.repeat(24), model: 'paid', free: false, label: 'OpenAI', provider: 'openai' };
    mocks.models.mockResolvedValue([free, sibling, paid]);
    mocks.select.mockImplementation(async (_org: string, _need: string, _level: string, options?: { models?: { model: string }[] }) => ({ primary: options?.models?.length === 1 ? paid : free, fallback: paid }));
    mocks.chat.mockImplementation(async (input: { model: string }) => input.model === free.model
      ? { requestId: 'outage', role: 'status', text: 'Rogly returned HTTP 503: the authentication database is temporarily unreachable.', costMicros: 0 }
      : { requestId: 'budget', role: 'status', text: 'AI budget cannot reserve $1.00: $0.66 available.', failureCategory: 'budget_exhausted', costMicros: 0 });
    const job = await proposed();
    const approved = await approveJob(admin, job.id, { completion: 'review' });
    await executeJobRun(approved.dryRunId!);
    expect(mocks.chat.mock.calls.map(([input]) => input.model)).toEqual([free.model, paid.model]);
    expect(await JobRun.findById(approved.dryRunId).lean()).toMatchObject({ status: 'failed', error: expect.stringContaining('AI budget cannot reserve') });
  });


  it('remembers 404 candidates before replacing them and never delivers the dead recommendation', async () => {
    const job = await proposed({ ...DESIGN, skill: 'link_building' });
    mocks.select.mockImplementation(async (_org: string, need: string) => ({
      primary: { profileId: (need === 'review' ? 'r' : 'w').repeat(24), model: need === 'review' ? 'review-model' : 'first-researcher', free: true, label: 'Test' },
      fallback: need === 'review' ? null : { profileId: 'f'.repeat(24), model: 'fallback-researcher', free: true, label: 'Test fallback' },
    }));
    let calls = 0;
    const result = (url: string) => JSON.stringify({ ...JSON.parse(GOOD), records: [{ values: {
      ...JSON.parse(GOOD).records[0].values, target_url: 'https://playbound.club/games', opportunity_url: url, relevance_score: 90,
      relevance_evidence: 'A directly relevant gaming resource for players with a visible free submission flow and clear evidence.',
      strategy_evidence: 'The approved strategy prioritizes the games directory and this resource serves the same player audience.',
    }, sources: [url] }] });
    mocks.chat.mockImplementation(async (input: { systemPrompt: string }) => ({ requestId: 'test', role: 'assistant', costMicros: 0,
      text: input.systemPrompt.startsWith('You check one run') ? '{"verdict":"pass","notes":"Verified."}' : result(++calls === 1 ? 'https://directory.example/missing/' : 'https://directory.example/real') }));
    mocks.verify.mockResolvedValueOnce({ hard: ['HTTP 404'], soft: [], missing: true }).mockResolvedValue({ hard: [], soft: [] });
    const approved = await approveJob(admin, job.id, { completion: 'review' });
    await executeJobRun(approved.dryRunId!);
    expect(await LinkOpportunity.findOne({ opportunityUrl: 'https://directory.example/missing' }).lean()).toMatchObject({ status: 'nonexistent' });
    expect(mocks.chat.mock.calls.slice(0, 2).map(([input]) => input.model)).toEqual(['first-researcher', 'first-researcher']);
    expect(mocks.chat.mock.calls.find(([input]) => String(input.systemPrompt).startsWith('You carry out one run'))?.[0].userText.slice(0, 1000)).toContain('UNVERIFIED_DIRECTORY_QUEUE_MARKER');
    expect(await LinkOpportunity.countDocuments({ status: 'recommended' })).toBe(1);
    expect((await JobRun.findById(approved.dryRunId).lean())?.output.records[0].values.opportunity_url).toBe('https://directory.example/real');
    await syncLinkOpportunities({ organizationId: org, companyId: new Types.ObjectId(companyId), jobId: new Types.ObjectId(), runId: new Types.ObjectId(),
      output: { records: [{ values: { opportunity_url: 'https://directory.example/missing/#again', target_url: 'https://playbound.club/another-page' }, sources: [] }], summary: '', gaps: [] } });
    expect(await LinkOpportunity.countDocuments({ status: 'recommended' })).toBe(1);
  });

  it('formats saved research once more on the next run instead of researching again', async () => {
    const job = await proposed({ ...DESIGN, schedule: { kind: 'daily', time: '09:00', timezone: 'UTC' } });
    await Job.updateOne({ _id: job.id }, { $set: { status: 'active', nextRunAt: new Date(Date.now() + 86400000) } });
    const prose = 'Deadlock releases on 2026-03-01. See https://deadlock.example and https://store.example/deadlock.';
    mocks.chat.mockImplementation(async () => ({ requestId: 'w', role: 'assistant', text: prose, costMicros: 0 }));
    const first = await runNow(admin, job.id);
    await executeJobRun(first.runId!);
    expect(await JobRun.findById(first.runId).lean()).toMatchObject({ status: 'failed', researchDraft: { text: prose, reused: false } });
    mocks.chat.mockClear();
    mocks.chat.mockImplementation(async (input: { systemPrompt: string }) => input.systemPrompt.startsWith('You check one run')
      ? { requestId: 'r', role: 'assistant', text: '{"verdict":"pass","notes":"Sourced."}', costMicros: 400 }
      : { requestId: 'w', role: 'assistant', text: GOOD, costMicros: 0 });
    const second = await runNow(admin, job.id);
    await executeJobRun(second.runId!);
    const [format] = mocks.chat.mock.calls[0];
    expect(format).toMatchObject({ toolProfile: 'none', jsonOutput: { schema: expect.objectContaining({ type: 'object' }) } });
    expect(format.userText).toContain(prose);
    expect(mocks.chat.mock.calls.some(([input]) => input.systemPrompt.startsWith('You carry out one run'))).toBe(false);
    const run = await JobRun.findById(second.runId).lean();
    expect(run?.output?.records[0].values.name).toBe('Deadlock');
    expect(run?.researchDraft).toBeUndefined();
    // Reused once only, so the same unreadable text cannot come back again and again.
    expect((await JobRun.findById(first.runId).lean())?.researchDraft?.reused).toBe(true);
  });

  it('holds a scheduled link run for a checked lead, but never for longer than a day', async () => {
    const job = await proposed({ ...DESIGN, skill: 'link_building', schedule: { kind: 'daily', time: '09:00', timezone: 'UTC' } });
    const at = (hours: number) => new Date(Date.UTC(2026, 10, 9, 9) + hours * 3_600_000);
    const due = (when: Date, more = {}) => Job.updateOne({ _id: job.id }, { $set: { status: 'active', nextRunAt: when, 'leadStock.checkedAt': when, ...more } });
    try {
      Object.assign(stock, { ready: 0, unchecked: 12 });
      await due(at(0));
      expect(await claimDueJobRuns(at(0))).toHaveLength(0);
      let row = await Job.findById(job.id).lean();
      expect(row).toMatchObject({ nextRunAt: at(0.5), leadStock: { waitingSince: at(0) } });
      expect(row?.events.filter(e => e.action === 'waiting_for_lead')).toHaveLength(1);
      expect(await claimDueJobRuns(at(0.5))).toHaveLength(0);
      row = await Job.findById(job.id).lean();
      expect(row?.events.filter(e => e.action === 'waiting_for_lead')).toHaveLength(1);
      const starts = async (when: Date) => { const runs = await claimDueJobRuns(when); await JobRun.deleteMany({ jobId: job.id }); return runs.length; };
      stock.ready = 1;
      expect(await starts(at(1))).toBe(1);
      expect((await Job.findById(job.id).lean())?.leadStock?.waitingSince).toBeUndefined();
      stock.ready = 0;
      await due(at(24), { 'leadStock.waitingSince': at(0) });
      expect(await starts(at(24))).toBe(1);
      await due(at(48), { 'leadStock.checkedAt': at(40) });
      expect(await starts(at(48))).toBe(1);
      stock.unchecked = 0;
      await due(at(72));
      expect(await starts(at(72))).toBe(1);
    } finally { Object.assign(stock, { ready: 0, unchecked: 0 }); }
  });

  it('bounds free formatting recovery without escalating malformed link research to a paid model', async () => {
    const job = await proposed({ ...DESIGN, skill: 'link_building' });
    mocks.select.mockImplementation(async (_org: string, need: string) => ({ primary: { profileId: (need === 'review' ? 'p' : 'w').repeat(24), model: need === 'review' ? 'paid-reviewer' : 'free-researcher', free: need !== 'review', label: 'Test' }, fallback: { profileId: 'f'.repeat(24), model: 'paid-researcher', free: false, label: 'Paid fallback' } }));
    mocks.chat.mockResolvedValue({ requestId: 'bad', role: 'assistant', text: 'No valid result JSON.', costMicros: 0 });
    const approved = await approveJob(admin, job.id, { completion: 'review' });
    await executeJobRun(approved.dryRunId!);
    // An unreadable draft counts as "nothing found": the free worker searches again, and no paid model is used.
    const called = mocks.chat.mock.calls.map(([input]) => input.model);
    expect(called.length).toBeGreaterThan(3);
    expect(called.every(model => model === 'free-researcher')).toBe(true);
    const failed = await JobRun.findById(approved.dryRunId).lean();
    expect(failed).toMatchObject({ status: 'failed', costMicros: 0 });
    expect(failed?.error).not.toContain('could not be read after a formatting retry');
  });

  it.each(['signature_outreach', 'casino_discovery'] as const)('replans %s from observed gaps without delivering an empty result', async skill => {
    const job = await proposed({ ...DESIGN, skill });
    await Job.updateOne({ _id: job.id }, { $set: { level: 'medium' } });
    await JobRun.create({ organizationId: org, companyId: new Types.ObjectId(), jobId: new Types.ObjectId(),
      researchSkill: skill, researchFamily: 'association', startedAt: new Date(), finishedAt: new Date(),
      status: 'completed', costMicros: 123, review: { verdict: 'pass', notes: 'Other company private notes' },
      output: { records: [{ sources: ['https://other-company.invalid/private'] }], summary: 'Private candidate', gaps: [] } });
    let plans = 0;
    const empty = JSON.stringify({ records: [], summary: 'Screened prospects', gaps: ['Official page inaccessible'] });
    mocks.chat.mockImplementation(async ({ systemPrompt, userText }) => {
      let text = empty;
      if (systemPrompt.startsWith('Choose a concrete research method')) {
        plans++;
        if (plans === 1) {
          expect(userText).toContain('association');
          expect(userText).toContain('"reviewedRecords":1');
          expect(userText).not.toMatch(/other-company|Private candidate|private notes/);
        }
        if (plans === 2) expect(userText).toContain('Official page inaccessible');
        text = JSON.stringify({ source: plans === 1 ? 'Industry directory' : 'Partner announcements', rationale: 'Public launch evidence', discovery: 'Find new entries', verification: 'Open the official page', pivot: 'Start from partners' });
      } else if (skill === 'signature_outreach' && userText.includes('Prospect search retry 1 of 3') && !userText.includes('Format the previous reply')) {
        text = 'Found a report but could not format the record.';
      } else if (systemPrompt.startsWith('Scout public sources')) {
        text = 'Discovery source was inaccessible.';
      } else if (systemPrompt.startsWith('You check one run')) {
        text = '{"verdict":"fail","notes":"No evidence"}';
      }
      return { requestId: 'test', role: 'assistant', text, costMicros: 100 };
    });
    const approved = await approveJob(admin, job.id, { completion: 'review' });
    await executeJobRun(approved.dryRunId!);
    const run = await JobRun.findById(approved.dryRunId).lean();
    expect(run?.status).toBe('failed');
    expect(plans).toBe(2);
    const planningCalls = mocks.chat.mock.calls.filter(([input]) => input.systemPrompt.startsWith('Choose a concrete research method'));
    expect(planningCalls.every(([input]) => input.standIn?.need === 'plan' && input.standIn?.level === 'medium')).toBe(true);
    if (skill === 'signature_outreach') expect(run?.modelPath).toEqual(expect.arrayContaining([expect.objectContaining({ note: 'Format retry' })]));
    expect(run?.modelPath.map((step: { note: string }) => step.note)).toContain('Scout candidate sources');
    expect(mocks.chat.mock.calls.some(([input]) => input.forceToolLoop && input.userText.includes('Partner announcements'))).toBe(true);
  });

  it('holds a spotlight during a source outage and rechecks only the existing candidate before independent review', async () => {
    const api = await import('./signatureQualification');
    const verify = vi.spyOn(api, 'qualifySignatureProspect').mockRejectedValueOnce(new Error('The source timed out')).mockResolvedValue('Verified primary evidence');
    vi.stubEnv('NUCLEAS_RELIABILITY_SPOTLIGHT', companyId);
    try {
      const job = await proposed({ ...DESIGN, skill: 'signature_outreach', schedule: {kind:'daily', time:'09:00', timezone:'UTC'} });
      const approved = await approveJob(admin, job.id, { completion: 'review' });
      const id = approved.dryRunId!;
      await Job.updateOne({ _id: job.id }, { $set: { status: 'active' } });
      await JobRun.updateOne({ _id: id }, { $set: { dryRun: false } });
      let discoveries = 0;
      mocks.chat.mockImplementation(async ({ systemPrompt, model }) => {
        if (model === 'gpt-6-sol') return {role:'status',text:'AI budget cannot reserve $2.00',costMicros:0};
        if (systemPrompt.startsWith('Choose a concrete')) return {role:'assistant',text:JSON.stringify({ source:'Founders', discovery:'Find dated launches', rationale:'Recent news' }),costMicros:0};
        discoveries++;
        return {role:'assistant',text:GOOD,costMicros:0,toolsUsed:['web_fetch']};
      });
      await executeJobRun(id);
      const saved = await JobRun.findById(id).lean();
      expect(saved?.deferredReview, saved?.error ?? undefined).toMatchObject({ retries:1, reason:'capacity' });
      expect(saved?.researchCheckpoint.output.records[0].values.website).toBe('https://deadlock.example');
      const baseline = discoveries;
      await JobRun.updateOne({ _id: id }, { $set: { queuedAt: new Date(0) } });
      await executeJobRun(id);
      const next = await JobRun.findById(id).lean();
      expect(next?.deferredReview, next?.error ?? undefined).toMatchObject({ retries:2, reason:'budget' });
      expect(verify).toHaveBeenCalledTimes(2);
      expect(discoveries).toBe(baseline);
      expect(await PublishDelivery.countDocuments({jobId:job.id})).toBe(0);
      await Job.updateOne({ _id: job.id }, { $set: { status: 'paused' } });
      await JobRun.updateOne({ _id: id }, { $set: { queuedAt: new Date(0) } });
      await executeJobRun(id);
      expect((await JobRun.findById(id))?.status).toBe('rejected');
      expect(verify).toHaveBeenCalledTimes(2);
    } finally { verify.mockRestore(); vi.unstubAllEnvs(); }
  });

  it('moves on from a Spotlight candidate with no Bluesky profile, searching again without paying', async () => {
    const job = await proposed({ ...DESIGN, skill: 'signature_outreach' });
    await Job.updateOne({ _id: job.id }, { $set: { level: 'medium' } });
    const free = { model: 'local', profileId: 'a'.repeat(24), free: true };
    const paid = { model: 'paid-research', profileId: 'b'.repeat(24), free: false };
    mocks.select.mockResolvedValue({ primary: free, fallback: paid });
    mocks.chat.mockImplementation(async ({ systemPrompt, userText }) => {
      let text = GOOD.replace('https://store.example/deadlock', 'https://store.steampowered.com/app/1422450/Deadlock/');
      if (systemPrompt.startsWith('Choose a concrete')) text = JSON.stringify({ source: 'Founders', discovery: 'Find dated launches', rationale: 'Current prospects' });
      else if (systemPrompt.startsWith('Scout public')) text = 'Scouted founder listings.';
      else if (userText.includes('Prospect search retry')) text = JSON.stringify({ records: [], summary: 'Unavailable', gaps: [] });
      return { requestId: 'test', role: 'assistant', text, costMicros: 0 };
    });
    const approved = await approveJob(admin, job.id, { completion: 'review' });
    await executeJobRun(approved.dryRunId!);
    expect(mocks.chat.mock.calls.some(([input]) => input.model === paid.model)).toBe(false);
    const calls = mocks.chat.mock.calls.filter(([input]) => input.userText.includes('Prospect search retry'));
    // Without a Bluesky profile to tag there is nothing to verify, so the retry looks for other companies.
    expect(calls[0][0]).toMatchObject({ forceToolLoop: true, userText: expect.stringContaining('Research a fresh shortlist') });
    expect(calls[0][0].userText).toContain('Moved on from deadlock.example');
    const planner = mocks.chat.mock.calls.find(([input]) => input.systemPrompt.startsWith('Choose a concrete'));
    expect(planner?.[0].userText).toContain('Start from the rarest requirement, a company Bluesky profile');
  });

  it('lets the selected paid researcher recover from an output limit before returning to free workers', async () => {
    const job = await proposed({ ...DESIGN, skill: 'signature_outreach' });
    await Job.updateOne({ _id: job.id }, { $set: { level: 'medium' } });
    const free = { model: 'local', profileId: 'a'.repeat(24), free: true };
    const paid = { model: 'paid-research', profileId: 'b'.repeat(24), free: false };
    mocks.select.mockResolvedValue({ primary: free, fallback: paid });
    let paidCalls = 0;
    mocks.chat.mockImplementation(async ({ systemPrompt, model }) => {
      if (model === paid.model) {
        paidCalls++;
        if (paidCalls === 1) return { requestId: 'limit', role: 'status', text: 'The remote model hit its output token limit before producing text.', failureCategory: 'invalid_response', costMicros: 90000 };
        return { requestId: 'retry', role: 'assistant', text: JSON.stringify({ records: [], summary: 'No verified prospect', gaps: [] }), toolsUsed: ['web_fetch'], costMicros: 10000 };
      }
      const text = systemPrompt.startsWith('Choose a concrete') ? JSON.stringify({ source: 'Founders', discovery: 'Find dated launches', rationale: 'Current prospects' })
        : systemPrompt.startsWith('Scout public') ? '{"candidates":[]}' : JSON.stringify({ records: [{ values: { company: 'Deadlock', website: 'https://deadlock.example', social: 'https://bsky.app/profile/deadlock.example' }, sources: ['https://deadlock.example'] }], summary: 'Found it.', gaps: [] });
      return { requestId: 'test', role: 'assistant', text, toolsUsed: ['web_fetch'], costMicros: 0 };
    });
    const approved = await approveJob(admin, job.id, { completion: 'review' });
    await executeJobRun(approved.dryRunId!);
    const calls = mocks.chat.mock.calls.filter(([input]) => input.model === paid.model);
    expect(calls).toHaveLength(2);
    expect(calls.map(([input]) => input.maxOutputTokensOverride)).toEqual([6000, 8192]);
    expect(calls[1][0].userText).toBe(calls[0][0].userText);
    const run = await JobRun.findById(approved.dryRunId).lean();
    expect(run?.costMicros).toBe(100000);
    expect(run?.modelPath).toEqual(expect.arrayContaining([expect.objectContaining({ note: 'Output budget retry', model: paid.model })]));
    expect(run?.status).toBe('failed');
  });

  describe('the job queue', () => {
    const running = async (at: Date, extra: Record<string, unknown> = {}) => {
      const job = await proposed({ ...DESIGN, title: `Job ${at.getTime()}` });
      const run = await JobRun.create({ organizationId: admin.organizationId, jobId: job.id, companyId, dryRun: true, status: 'running', startedAt: at, executionStartedAt: at, leaseExpiresAt: new Date(Date.now() + 600_000), leaseOwner: 'x', ...extra });
      return { job, run };
    };

    beforeEach(async () => {
      // Exercise the old full-queue cases with two additional occupied slots.
      for (let i = 0; i < 2; i++) {
        const existing = await running(new Date(Date.now() - 300_000 - i * 1000));
        await queueIfBusy(existing.run._id);
      }
    });
    it('starts one run when two people ask to run the same work together', async () => {
      const job = await proposed(DESIGN);
      await Job.updateOne({ _id: job.id }, { $set: { status: 'active' } });
      const results = await Promise.all([runNow(admin, job.id), runNow(admin, job.id)]);
      expect(results.filter(r => r.ok)).toHaveLength(1);
      expect(await JobRun.countDocuments({ jobId: job.id, status: 'running' })).toBe(1);
    });

    it('requeues the same interrupted research with its evidence before spending on another attempt', async () => {
      const expired = await running(new Date(), { leaseExpiresAt: new Date(0), researchCheckpoint: { key: 'draft', output: { summary: 'Retained evidence' } } });
      await sweepJobs();
      expect(await JobRun.findById(expired.run._id)).toMatchObject({ status: 'running', attempt: 2, researchCheckpoint: { key: 'draft' } });
      expect(await nextQueuedRunId()).toBe(String(expired.run._id));
      expect(await heartbeatJobRun(expired.run._id, 'x')).toBe(false);
      await sweepJobs();
      expect((await JobRun.findById(expired.run._id))?.attempt).toBe(2);
    });

    it('rebuilds saved link results without another model call or duplicate row', async () => {
      const { run } = await running(new Date());
      await JobRun.updateOne({ _id: run._id }, { $set: { status: 'needs_review', linkResultPending: true,
        output: { records: [{ values: { opportunity_url: 'https://directory.test/submit', target_url: 'https://playbound.club/' }, sources: [] }], gaps: [], summary: '' },
      } });
      const calls = mocks.chat.mock.calls.length;
      await recoverPendingLinkResults();
      await recoverPendingLinkResults();
      expect(await LinkOpportunity.countDocuments({ runId: run._id })).toBe(1);
      expect(mocks.chat.mock.calls).toHaveLength(calls);
    });

    it('admits three research runs and queues the fourth', async () => {
      await JobRun.deleteMany({});
      const results: boolean[] = [];
      for (let i = 0; i < 4; i++) {
        const next = await running(new Date(Date.now() + i));
        results.push(await queueIfBusy(next.run._id));
      }
      expect(results).toEqual([false, false, false, true]);
    });
    it('runs the first job and queues the next, saying what it waits for', async () => {
      const first = await running(new Date(Date.now() - 60_000));
      const second = await running(new Date());
      expect(await queueIfBusy(first.run._id)).toBe(false);
      expect(await queueIfBusy(second.run._id)).toBe(true);
      const queued = (await JobRun.findById(second.run._id).lean())!;
      expect(queued.status).toBe('running');
      expect(queued.executionStartedAt).toBeUndefined();
      expect(queued.leaseOwner).toBeUndefined();
      expect(queued.progressState?.label).toContain('Queued: starts when');
      expect(queued.leaseExpiresAt!.getTime()).toBeGreaterThan(Date.now() + 23 * 3600_000);
      await JobRun.deleteMany({});
    });

    it('survives the stuck-run sweep while it waits, and can be claimed when its turn comes', async () => {
      const first = await running(new Date(Date.now() - 60_000));
      const second = await running(new Date());
      await queueIfBusy(first.run._id);
      await queueIfBusy(second.run._id);
      await sweepJobs();
      expect((await JobRun.findById(second.run._id).lean())?.status).toBe('running');
      expect(await nextQueuedRunId()).toBe(String(second.run._id));
      await JobRun.updateOne({ _id: first.run._id }, { $set: { status: 'completed' } });
      const claim = await claimJobRunExecution(String(second.run._id));
      expect(claim).not.toBeNull();
      expect(await queueIfBusy(second.run._id)).toBe(false);
      expect((await JobRun.findById(second.run._id).lean())?.queuedAt).toBeUndefined();
      expect(await nextQueuedRunId()).toBeNull();
      await JobRun.deleteMany({});
    });

    it('takes the longest waiting run first, and keeps its place if it has to wait again', async () => {
      const holder = await running(new Date(Date.now() - 120_000));
      await queueIfBusy(holder.run._id);
      const older = await running(new Date(Date.now() - 60_000));
      const newer = await running(new Date());
      await queueIfBusy(older.run._id, new Date(Date.now() - 30_000));
      await queueIfBusy(newer.run._id);
      expect(await nextQueuedRunId()).toBe(String(older.run._id));
      const before = (await JobRun.findById(older.run._id).lean())!.queuedAt;
      await claimJobRunExecution(String(older.run._id));
      expect(await queueIfBusy(older.run._id)).toBe(true);
      expect((await JobRun.findById(older.run._id).lean())?.queuedAt).toEqual(before);
      await JobRun.deleteMany({});
    });

    it('does not let a dead run block the queue', async () => {
      const dead = await running(new Date(Date.now() - 60_000), { queueSlot: true, leaseExpiresAt: new Date(Date.now() - 1000) });
      const next = await running(new Date());
      expect(await queueIfBusy(next.run._id)).toBe(false);
      await JobRun.deleteOne({ _id: dead.run._id });
      await JobRun.deleteMany({});
    });

    it('queues a real run without doing any work or waking itself, then wakes the next when one finishes', async () => {
      process.env.CRON_SECRET = 'test-cron';
      const realFetch = globalThis.fetch;
      const wakes = vi.fn<typeof fetch>(async () => new Response('{}'));
      globalThis.fetch = wakes;
      try {
        const holder = await running(new Date(Date.now() - 60_000));
        await queueIfBusy(holder.run._id);
        const job = await proposed(DESIGN);
        mocks.chat.mockClear();
        mocks.chat.mockImplementation(async () => ({ requestId: 'test', role: 'assistant', text: GOOD, costMicros: 0 }));
        const approved = await approveJob(admin, job.id, { completion: 'review' });
        await executeJobRun(approved.dryRunId!);
        expect(mocks.chat).not.toHaveBeenCalled();
        expect(wakes).not.toHaveBeenCalled();
        expect((await JobRun.findById(approved.dryRunId).lean())?.queuedAt).toBeDefined();
        await JobRun.updateOne({ _id: holder.run._id }, { $set: { status: 'completed' } });
        await executeJobRun(approved.dryRunId!);
        expect(mocks.chat).toHaveBeenCalled();
        expect((await JobRun.findById(approved.dryRunId).lean())?.status).not.toBe('running');
      } finally {
        globalThis.fetch = realFetch;
        delete process.env.CRON_SECRET;
        await JobRun.deleteMany({});
      }
    });

    it('wakes the queue only when something is waiting', async () => {
      process.env.CRON_SECRET = 'test-cron';
      try {
        const fetcher = vi.fn<typeof fetch>(async () => new Response('{}'));
        await wakeJobQueue(fetcher);
        expect(fetcher).not.toHaveBeenCalled();
        const first = await running(new Date(Date.now() - 60_000));
        const second = await running(new Date());
        await queueIfBusy(first.run._id);
        await queueIfBusy(second.run._id);
        await wakeJobQueue(fetcher);
        expect(String(fetcher.mock.calls[0]?.[0])).toContain('/api/cron/job-queue');
        await expect(wakeJobQueue(vi.fn<typeof fetch>(async () => { throw new Error('offline'); }))).resolves.toBeUndefined();
        await JobRun.deleteMany({});
      } finally {
        delete process.env.CRON_SECRET;
      }
    });
  });

  describe('free model legwork on a Spotlight run', () => {
    const free = { model: 'local', profileId: 'a'.repeat(24), free: true };
    const bare = JSON.stringify({ records: [], summary: 'Nobody', gaps: [] });
    const planner = JSON.stringify({ source: 'Bluesky', discovery: 'Find profiles', rationale: 'Rarest first' });
    const answer = (text: string, toolsUsed: string[] = []) => ({ requestId: 'test', role: 'assistant', text, costMicros: 0, toolsUsed });
    const saved = () => ResearchEvidence.create({ organizationId: admin.organizationId, companyId, skill: 'signature_outreach', domain: 'transistor.com', name: 'Transistor', website: 'https://transistor.com/', pageStatus: 'opened', checkedAt: new Date(), facts: [{ field: 'bluesky', value: 'https://bsky.app/profile/transistor.com', source: 'https://transistor.com/', method: 'Link found on the official homepage in a real browser' }] });

    beforeEach(() => { process.env.NUCLEAS_BROWSER_WORKER_URL = 'https://worker.test'; process.env.NUCLEAS_BROWSER_WORKER_SECRET = 'fixture-browser-secret'; });
    afterEach(async () => {
      delete process.env.NUCLEAS_BROWSER_WORKER_URL;
      delete process.env.NUCLEAS_BROWSER_WORKER_SECRET;
      search.hits = [{ provider: 'searxng' }];
      await ResearchEvidence.deleteMany({});
    });

    it('starts from a lead that was already checked instead of searching', async () => {
      const method = 'Opened and confirmed by Nucleas', about = 'https://transistor.com/about';
      const lead = await saved();
      await ResearchEvidence.updateOne({ _id: lead._id }, { $push: { facts: { $each: [
        { field: 'team', value: 'We are a team of 4 people in Montreal', source: about, method, checkedAt: new Date() },
        { field: 'person', value: 'Justin Jackson, Co-founder', source: about, method, checkedAt: new Date() },
        { field: 'logo', value: 'https://transistor.com/transistor-logo.png', source: 'https://transistor.com/', method, checkedAt: new Date() }] } } });
      mocks.browser.mockImplementation(async (url: string) => ({ url, text: 'We are a team of 4 people in Montreal. Justin Jackson, Co-founder. '.repeat(8), title: 'Transistor', images: [], links: ['https://bsky.app/profile/transistor.com', about] }));
      mocks.select.mockResolvedValue({ primary: free, fallback: null });
      mocks.chat.mockImplementation(async () => answer(bare));
      const job = await proposed({ ...DESIGN, skill: 'signature_outreach' });
      const approved = await approveJob(admin, job.id, { completion: 'review' });
      await executeJobRun(approved.dryRunId!);
      const run = await JobRun.findById(approved.dryRunId).lean();
      expect(run?.modelPath[0]).toMatchObject({ note: 'Started from a checked lead' });
      expect(run?.modelPath.some((step: { note: string }) => /search method|Scout|First attempt|Check a saved lead/.test(step.note))).toBe(false);
      const record = JSON.stringify([run?.output, run?.error]);
      expect(record).toContain('https://bsky.app/profile/transistor.com');
      expect(record).toContain('Justin');
    });

    it('rescues cited studios from a misplaced shortlist and rechecks their sites before reuse', async () => {
      const job = await proposed({ ...DESIGN, skill: 'signature_outreach', schedule: { kind: 'daily', time: '09:00', timezone: 'UTC' } });
      await Job.updateOne({ _id: job.id }, { $set: { status: 'active', nextRunAt: new Date(Date.now() + 86400000) } });
      mocks.select.mockResolvedValue({ primary: free, fallback: null });
      const records = [
        { values: { company: 'Stray Fawn Studio', person_source: 'https://strayfawnstudio.com/about-us/' },
          sources: ['https://strayfawnstudio.com/about-us/', 'https://bsky.app/profile/strayfawnstudio.bsky.social', 'https://strayfawnstudio.com/presskit/'] },
        { values: { company: 'Profile alone' }, sources: ['https://bsky.app/profile/other.bsky.social'] },
      ];
      mocks.browser.mockImplementation(async (url: string) => ({ url, text: 'x'.repeat(400), title: 'Studio', images: [], links: ['https://bsky.app/profile/strayfawnstudio.bsky.social', url+'about-us/', url+'presskit/'] }));
      mocks.chat.mockImplementation(async ({ systemPrompt }) => {
        if (systemPrompt.startsWith('Choose a concrete')) return answer(planner);
        if (systemPrompt.startsWith('Scout public')) return answer(bare);
        return answer(JSON.stringify({ records, summary: 'Only a shortlist', gaps: [] }), ['web_fetch']);
      });
      const started = await runNow(admin, job.id);
      await executeJobRun(started.runId!);
      const run = await JobRun.findById(started.runId).lean();
      expect(run).toMatchObject({ status: 'completed', outcomeKind: 'research_progress', output: { records: [] } });
      expect(run?.output?.summary).toContain('Stray Fawn Studio');
      const rows = await ResearchEvidence.find({ companyId }).lean();
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ website: 'https://strayfawnstudio.com/', staleRuns: 1, facts: expect.arrayContaining([expect.objectContaining({field:'bluesky'})]) });
      expect(mocks.chat.mock.calls.some(([input]) => input.userText.includes('Finish verifying these saved leads') && input.userText.includes('Stray Fawn Studio'))).toBe(true);
    });

    it('gives each saved lead a small job, saves what checks out, and passes it on', async () => {
      await saved();
      const job = await proposed({ ...DESIGN, skill: 'signature_outreach' });
      mocks.select.mockResolvedValue({ primary: free, fallback: null });
      mocks.browser.mockImplementation(async (url: string) => ({ url, text: 'x', plainText: 'Email hello@transistor.com any time', links: [] }));
      const prompts: string[] = [];
      mocks.chat.mockImplementation(async ({ systemPrompt, userText }) => {
        prompts.push(userText);
        if (systemPrompt.startsWith('Choose a concrete')) return answer(planner);
        if (systemPrompt.startsWith('Scout public') && userText.includes('Check one company')) return answer(JSON.stringify({ contact_source: 'https://transistor.com/contact', email: 'hello@transistor.com', team_source: 'https://transistor.com/about', team_quote: 'A made up quote' }), ['web_fetch']);
        return answer(bare, ['web_fetch']);
      });
      const approved = await approveJob(admin, job.id, { completion: 'review' });
      await executeJobRun(approved.dryRunId!);
      const lead = await ResearchEvidence.findOne({ domain: 'transistor.com' }).lean();
      expect(lead?.facts?.map((fact) => fact.field)).toEqual(['bluesky', 'email']);
      const run = await JobRun.findById(approved.dryRunId).lean();
      expect(run?.researchProgress).toMatchObject({ verified: 1, recalled: 1, searchDown: false });
      expect(prompts.find((text) => text.includes('Check one company'))?.length).toBeLessThan(1500);
      expect(prompts.some((text) => text.includes('Anything under verified was confirmed') && text.includes('hello@transistor.com'))).toBe(true);
      const step = (run?.modelPath as { outcome?: string }[]).find((entry) => entry.outcome?.includes('Confirmed by Nucleas'));
      expect(step?.outcome).toContain('Not confirmed, team: the quote is not on that page');
    });

    it('tells a free model that opened nothing, and gives it one more try', async () => {
      const job = await proposed({ ...DESIGN, skill: 'signature_outreach' });
      mocks.select.mockResolvedValue({ primary: free, fallback: null });
      const pushes: string[] = [];
      mocks.chat.mockImplementation(async ({ systemPrompt, userText }) => {
        if (systemPrompt.startsWith('Choose a concrete')) return answer(planner);
        if (userText.includes('You answered without opening any page')) { pushes.push(userText); return answer(bare, ['web_fetch']); }
        return answer(bare, ['web_search']);
      });
      const approved = await approveJob(admin, job.id, { completion: 'review' });
      await executeJobRun(approved.dryRunId!);
      expect(pushes.length).toBeGreaterThan(0);
    });

    it('survives an unreadable reply and still gives the next attempt its turn', async () => {
      const paid = { model: 'paid-research', profileId: 'b'.repeat(24), free: false };
      const job = await proposed({ ...DESIGN, skill: 'signature_outreach' });
      await Job.updateOne({ _id: job.id }, { $set: { level: 'medium' } });
      mocks.select.mockResolvedValue({ primary: free, fallback: paid });
      let replies = 0;
      mocks.chat.mockImplementation(async ({ systemPrompt }) => {
        if (systemPrompt.startsWith('Choose a concrete')) return answer(planner);
        if (systemPrompt.startsWith('Scout public')) return answer('{"candidates":[]}', ['web_fetch']);
        replies += 1;
        return answer(replies === 2 ? '{"records": [{"values": {}}, "summary": "broken"}' : bare, ['web_fetch']);
      });
      const approved = await approveJob(admin, job.id, { completion: 'review' });
      await executeJobRun(approved.dryRunId!);
      expect(replies).toBeGreaterThan(2);
      // Nothing was found, so there is nothing worth paying to finish.
      expect(mocks.chat.mock.calls.some(([input]) => input.model === paid.model)).toBe(false);
      const run = await JobRun.findById(approved.dryRunId).lean();
      expect(run?.error).not.toContain('failed output validation');
    });

    it('says when search is down', async () => {
      search.hits = [{ provider: 'wikipedia' }];
      const job = await proposed({ ...DESIGN, skill: 'signature_outreach' });
      mocks.select.mockResolvedValue({ primary: free, fallback: null });
      mocks.chat.mockImplementation(async ({ systemPrompt }) => answer(systemPrompt.startsWith('Choose a concrete') ? planner : bare, ['web_fetch']));
      const approved = await approveJob(admin, job.id, { completion: 'review' });
      await executeJobRun(approved.dryRunId!);
      expect((await JobRun.findById(approved.dryRunId).lean())?.researchProgress).toMatchObject({ searchDown: true });
    });
  });

  it('keeps what workers screened when a Spotlight run finds nobody, but only from calls that opened pages', async () => {
    process.env.NUCLEAS_BROWSER_WORKER_URL = 'https://worker.test';
    process.env.NUCLEAS_BROWSER_WORKER_SECRET = 'fixture-browser-secret';
    try {
      const job = await proposed({ ...DESIGN, skill: 'signature_outreach' });
      const free = { model: 'local', profileId: 'a'.repeat(24), free: true };
      mocks.select.mockResolvedValue({ primary: free, fallback: null });
      mocks.browser.mockImplementation(async (url: string) => ({ url, title: 'Site', text: 'x'.repeat(400), note: '', images: [], links: [`${url}about`, 'https://bsky.app/profile/company.com', `${url}pricing`] }));
      const screened = (name: string, website: string) => JSON.stringify({ records: [], summary: 'Nobody qualified', gaps: [], screened: [{ name, website, checked: [website], gap: 'No growth evidence' }] });
      let attempts = 0;
      mocks.chat.mockImplementation(async ({ systemPrompt }) => {
        if (systemPrompt.startsWith('Choose a concrete')) return { requestId: 'test', role: 'assistant', text: JSON.stringify({ source: 'Bluesky', discovery: 'Find profiles', rationale: 'Rarest first' }), costMicros: 0 };
        if (systemPrompt.startsWith('Scout public')) return { requestId: 'test', role: 'assistant', text: 'No candidates yet.', costMicros: 0, toolsUsed: ['web_search'] };
        attempts += 1;
        // The first call opened pages. The next only searched, so what it claims is repeating what it was told.
        return attempts === 1
          ? { requestId: 'test', role: 'assistant', text: screened('Buttondown', 'https://buttondown.com/'), costMicros: 0, toolsUsed: ['web_search', 'web_fetch'] }
          : { requestId: 'test', role: 'assistant', text: screened('Plausible', 'https://plausible.io/'), costMicros: 0, toolsUsed: ['web_search'] };
      });
      const approved = await approveJob(admin, job.id, { completion: 'review' });
      await executeJobRun(approved.dryRunId!);
      const saved = await ResearchEvidence.find({ skill: 'signature_outreach' }).lean();
      expect(saved.map((row) => row.domain)).toEqual(['buttondown.com']);
      expect(saved[0]).toMatchObject({ qualificationGap: 'No growth evidence', pageStatus: 'opened', facts: expect.arrayContaining([expect.objectContaining({ field: 'bluesky' })]) });
      const retry = mocks.chat.mock.calls.map(([input]) => input.userText as string).find((text) => text.includes('Prospect search retry'));
      expect(retry).toContain('Already screened this run and saved, so find others: Buttondown');
      expect(retry).toContain('Finish verifying these saved leads');
      expect(retry).toContain('https://buttondown.com/');
      const run = await JobRun.findById(approved.dryRunId).lean();
      expect(run?.researchProgress).toMatchObject({ discovered: 1, opened: 1, needsCheck: 1 });
    } finally {
      delete process.env.NUCLEAS_BROWSER_WORKER_URL;
      delete process.env.NUCLEAS_BROWSER_WORKER_SECRET;
      await ResearchEvidence.deleteMany({});
    }
  });

  it('pays to finish a real link candidate missing evidence, but never to repeat a search that found nothing', async () => {
    const free = { profileId: 'f'.repeat(24), model: 'free-worker', free: true, label: 'Rogly' };
    const paid = { profileId: 'p'.repeat(24), model: 'paid-reviewer', free: false, label: 'OpenAI', blendedPricePer1M: 0.1 };
    mocks.models.mockResolvedValue([free, paid]);
    mocks.select.mockImplementation(async (_org: string, need: string, level: string) => ({ primary: need === 'review' && level !== 'free' ? paid : free, fallback: null }));
    const values = { ...JSON.parse(GOOD).records[0].values, target_url: 'https://playbound.club/games', opportunity_url: 'https://directory.example/page', relevance_score: 90,
      relevance_evidence: 'A directly relevant gaming directory with a visible free submission flow and exact evidence on the page.',
      strategy_evidence: 'The approved strategy prioritizes games directories that reach this same audience and match the target page.' };
    const models: string[] = [];
    mocks.chat.mockImplementation(async (input: { systemPrompt: string; model: string }) => {
      if (input.systemPrompt.startsWith('You check one run')) return { requestId: 'review', role: 'assistant', text: '{"verdict":"pass","notes":"Sourced."}', costMicros: 0 };
      models.push(input.model);
      // The free model names a real page but never proves the fit; the paid one does.
      const found = { ...values, opportunity_url: 'https://directory.example/real', ...(input.model === paid.model ? {} : { strategy_evidence: '' }) };
      return { requestId: 'work', role: 'assistant', costMicros: 0, toolsUsed: ['web_fetch'], text: JSON.stringify({ records: [{ values: found, sources: [found.opportunity_url] }], summary: `From ${input.model}`, gaps: [] }) };
    });
    mocks.verify.mockImplementation(async (input: { url: string }) => (input.url.endsWith('/real') ? { hard: [], soft: [] } : { hard: ['HTTP 404'], soft: [], missing: true }));

    const job = await proposed({ ...DESIGN, skill: 'link_building' });
    await Job.updateOne({ _id: job.id }, { $set: { level: 'low' } });
    const approved = await approveJob(admin, job.id, { completion: 'review' });
    await executeJobRun(approved.dryRunId!);
    const run = await JobRun.findById(approved.dryRunId).lean();
    expect(models[0]).toBe(free.model);
    expect(models).toContain(paid.model);
    expect(run?.status).toBe('needs_review');
    expect(run?.output?.summary).toBe(`From ${paid.model}`);

    models.length = 0;
    mocks.verify.mockImplementation(async () => ({ hard: ['HTTP 404'], soft: [], missing: true }));
    const freeJob = await proposed({ ...DESIGN, skill: 'link_building' });
    await Job.updateOne({ _id: freeJob.id }, { $set: { level: 'low' } });
    const freeRun = await approveJob(admin, freeJob.id, { completion: 'review' });
    await executeJobRun(freeRun.dryRunId!);
    expect(models).not.toContain(paid.model);
    expect(await JobRun.findById(freeRun.dryRunId).lean()).toMatchObject({status: 'needs_review', outcomeKind: 'research_progress', output: {records: []}});
  });

  it('parks only the eligibility review and resumes the same evidence once without a second discovery',async()=>{
    const worker={profileId:'f'.repeat(24),model:'worker',free:true,label:'Rogly'};
    const reviewer={profileId:'a'.repeat(24),model:'reviewer',free:false,label:'Paid'};
    mocks.models.mockResolvedValue([worker,reviewer]);
    mocks.select.mockImplementation(async(_org,need,level,options)=>({primary:options?.decisionRecovery?null:need==='review'?reviewer:worker,fallback:null}));
    const values={...JSON.parse(GOOD).records[0].values,opportunity_url:'https://example.org/list',relevance_score:90,
      relevance_evidence:'"Our free directory accepts game submissions from software publishers and helps PC players compare multiplayer games."',
      strategy_evidence:'The approved strategy prioritizes genuinely eligible directories for this audience and target page.'};
    let discoveries=0,reviews=0;
    mocks.chat.mockImplementation(async({model})=>{
      if(model===reviewer.model){reviews++;return {role:'status',text:'AI budget cannot reserve $2.00',costMicros:0};}
      discoveries++;
      return {role:'assistant',costMicros:0,text:JSON.stringify({records:[{values,sources:[values.opportunity_url]}],summary:'Candidate.',gaps:[]})};
    });
    mocks.verify.mockImplementation(async(input,{judge})=>{
      await judge({company:input.company,page:{text:'Free submission',title:'Directory',description:'',finalUrl:input.url}});
      return {hard:[],soft:['Eligibility review did not complete for this site'],unanswered:true};
    });
    const job=await proposed({...DESIGN,skill:'link_building'});
    const approved=await approveJob(admin,job.id,{completion:'review'});
    const id=approved.dryRunId!;
    await Job.updateOne({_id:job.id},{$set:{status:'active'}});
    await JobRun.updateOne({_id:id},{$set:{dryRun:false}});
    await executeJobRun(id);
    const saved=await JobRun.findById(id).lean();
    expect(saved?.status,saved?.error??undefined).toBe('running');
    expect(saved?.deferredReview).toMatchObject({retries:1,reason:'budget'});
    expect(saved?.researchCheckpoint.output.summary).toBe('Candidate.');
    expect(saved?.leaseOwner).toBeUndefined();
    expect(await claimJobRunExecution(id)).toBeNull();
    expect(await nextQueuedRunId()).not.toBe(id);
    expect(reviews).toBe(1);
    const before=discoveries;
    await JobRun.updateOne({_id:id},{$set:{queuedAt:new Date(0)}});
    await Promise.all([executeJobRun(id),executeJobRun(id)]);
    expect(discoveries).toBe(before);
    expect(reviews).toBe(2);
    expect((await JobRun.findById(id).lean())?.deferredReview?.retries).toBe(2);
    expect(await LinkOpportunity.countDocuments({status:'recommended'})).toBe(0);
    // A qualified free reviewer becomes available. Only the saved review resumes.
    const backup={...worker,model:'checked-free',profileId:'c'.repeat(24)};
    mocks.models.mockResolvedValue([worker,reviewer,backup]);
    mocks.select.mockImplementation(async(_org,need,level,options)=>({primary:options?.decisionRecovery?backup:need==='review'?reviewer:worker,fallback:null}));
    mocks.chat.mockImplementation(async({model})=>{
      if(model===reviewer.model)return {role:'status',text:'AI budget cannot reserve $2.00',costMicros:0};
      if(model===backup.model)return {role:'assistant',text:JSON.stringify({verdict:'pass',reason:'The independent source supports this listing.'}),costMicros:0};
      discoveries++;
      return {role:'status',text:'Unexpected discovery.'};
    });
    mocks.verify.mockImplementation(async(input,{judge})=>{
      const result=await judge({company:input.company,page:{text:'Free submission',title:'Directory',description:'',finalUrl:input.url}});
      return result?.verdict==='pass'?{hard:[],soft:[]}:{hard:[],soft:['Eligibility review did not complete for this site']};
    });
    await JobRun.updateOne({_id:id},{$set:{queuedAt:new Date(0)}});
    await executeJobRun(id);
    const finished=await JobRun.findById(id).lean();
    expect(finished?.deferredReview).toBeUndefined();
    expect(finished?.modelPath).toContainEqual(expect.objectContaining({model:backup.model,dispatch:'received',note:'Placement eligibility check'}));
    expect(finished?.status,JSON.stringify(finished?.issues)).toBe('needs_review');
    expect(discoveries).toBe(before);
  });

  it('surfaces a budget-blocked link retry once, preserving the failed evidence without recommending it', async () => {
    const free = { profileId: 'f'.repeat(24), model: 'free-worker', free: true, label: 'Rogly' };
    const paid = { profileId: 'p'.repeat(24), model: 'paid-research', free: false, label: 'Paid' };
    mocks.models.mockResolvedValue([free, paid]);
    mocks.select.mockImplementation(async (_org: string, need: string) => ({ primary: need === 'review' ? paid : free, fallback: null }));
    const refusal = 'AI budget cannot reserve $2.00: $1.65 available, $45.35 spent and $28.00 held for unconfirmed usage, within a $75.00 monthly limit.';
    const values = { ...JSON.parse(GOOD).records[0].values, opportunity_url: 'https://directory.example/unverified', relevance_score: 90,
      relevance_evidence: 'This directory may offer a free listing, but the public external-link submission path has not been verified.',
      strategy_evidence: 'The approved strategy prioritizes genuinely eligible directories for this audience and target page.' };
    mocks.chat.mockImplementation(async ({ model }) => model === paid.model
      ? { requestId: 'admission', role: 'status', text: refusal }
      : { requestId: 'research', role: 'assistant', costMicros: 0, text: JSON.stringify({ records: [{ values, sources: [values.opportunity_url] }], summary: 'Unverified candidate.', gaps: [] }) });
    mocks.verify.mockResolvedValue({ hard: [], soft: ['The relevance evidence quotes nothing from the opportunity page.'] });
    const job = await proposed({ ...DESIGN, skill: 'link_building' });
    const approved = await approveJob(admin, job.id, { completion: 'review' });
    await executeJobRun(approved.dryRunId!);
    const run = await JobRun.findById(approved.dryRunId).lean();
    expect(run?.error).toContain(refusal);
    expect(run?.error).not.toContain('No verified link-building opportunity found');
    expect(run?.issues).toEqual(expect.arrayContaining([
      expect.objectContaining({ problem: expect.stringContaining('quotes nothing') }),
      expect.objectContaining({ field: 'execution', problem: refusal }),
    ]));
    expect(mocks.chat.mock.calls.filter(([input]) => input.model === paid.model)).toHaveLength(1);
    expect(run?.output?.summary).toBe('Unverified candidate.'); // Retained for diagnosis, never recommended.
    expect(await LinkOpportunity.countDocuments({ status: 'recommended' })).toBe(0);
  });

  it.each([true, false])('moves on from a quote mismatch without blacklisting or counting it (replacement found: %s)', async replace => {
    const job = await proposed({ ...DESIGN, skill: 'link_building', schedule: { kind: 'daily', time: '09:00', timezone: 'UTC' } });
    await Job.updateOne({ _id: job.id }, { $set: { level: 'free', status: 'active', nextRunAt: new Date(Date.now() + 86400000) } });
    const worker = { profileId: 'f'.repeat(24), model: 'free-worker', free: true, label: 'Rogly' };
    mocks.models.mockResolvedValue([worker]);
    mocks.select.mockResolvedValue({ primary: worker, fallback: null });
    let movedOn = false;
    mocks.chat.mockImplementation(async ({ systemPrompt, userText }) => {
      if (systemPrompt.startsWith('You check one run')) return { requestId: 'review', role: 'assistant', text: '{"verdict":"pass","notes":"Sourced."}', costMicros: 0 };
      if (userText.includes('Skip these domains') && userText.includes('browse.fyi')) movedOn = true;
      const url = movedOn && replace ? 'https://next.example/submit' : 'https://browse.fyi/submit/';
      const values = { ...JSON.parse(GOOD).records[0].values, opportunity_url: url, relevance_score: 90, target_url: 'https://playbound.club/games',
        relevance_evidence: 'A directly relevant gaming directory with a visible free submission flow and exact evidence on the page.',
        strategy_evidence: 'The approved strategy prioritizes games directories that reach this same audience and match the target page.' };
      return { requestId: 'work', role: 'assistant', costMicros: 0, toolsUsed: ['web_fetch'], text: JSON.stringify({ records: [{ values, sources: [url] }], summary: 'Candidate.', gaps: [] }) };
    });
    mocks.verify.mockImplementation(async ({ url }) => url.includes('browse.fyi')
      ? { hard: ['None of the passages quoted as evidence appear on https://browse.fyi/submit/.'], soft: [], evidenceUnresolved: true }
      : { hard: [], soft: [] });
    const started = await runNow(admin, job.id);
    await executeJobRun(started.runId!);
    const run = await JobRun.findById(started.runId).lean();
    expect(movedOn).toBe(true);
    expect(setAside.save).toHaveBeenCalledWith(expect.anything(), 'https://browse.fyi/submit/', expect.stringContaining('None of the passages'));
    expect(mocks.verify.mock.calls.filter(([input]) => input.url.includes('browse.fyi'))).toHaveLength(1);
    expect(await LinkOpportunity.countDocuments({ opportunityUrl: /browse\.fyi/ })).toBe(0);
    if (replace) {
      expect(run?.status).not.toBe('failed');
      expect(run?.output?.records[0].values.opportunity_url).toBe('https://next.example/submit');
    } else {
      expect(run).toMatchObject({ status: 'completed', outcomeKind: 'research_progress', output: { records: [] } });
      expect(run?.output?.summary).toContain('Set aside browse.fyi');
    }
  });

  it('does not read a site an earlier run set aside, and searches elsewhere instead', async () => {
    const job = await proposed({ ...DESIGN, skill: 'link_building', schedule: { kind: 'daily', time: '09:00', timezone: 'UTC' } });
    await Job.updateOne({ _id: job.id }, { $set: { level: 'free', status: 'active', nextRunAt: new Date(Date.now() + 86400000) } });
    const worker = { profileId: 'f'.repeat(24), model: 'free-worker', free: true, label: 'Rogly' };
    mocks.models.mockResolvedValue([worker]);
    mocks.select.mockResolvedValue({ primary: worker, fallback: null });
    setAside.known.mockImplementation((urls: string[]) => new Map(urls.some(url => url.includes('browse.fyi')) ? [['browse.fyi', 'Set aside until 2027-01-04: unverified.']] : []));
    mocks.chat.mockImplementation(async ({ systemPrompt, userText }) => {
      if (systemPrompt.startsWith('You check one run')) return { requestId: 'review', role: 'assistant', text: '{"verdict":"pass","notes":"Sourced."}', costMicros: 0 };
      const url = userText.includes('Skip these domains') ? 'https://next.example/submit' : 'https://browse.fyi/submit/';
      const values = { ...JSON.parse(GOOD).records[0].values, opportunity_url: url, relevance_score: 90, target_url: 'https://playbound.club/games',
        relevance_evidence: 'A directly relevant gaming directory with a visible free submission flow and exact evidence on the page.',
        strategy_evidence: 'The approved strategy prioritizes games directories that reach this same audience and match the target page.' };
      return { requestId: 'work', role: 'assistant', costMicros: 0, toolsUsed: ['web_fetch'], text: JSON.stringify({ records: [{ values, sources: [url] }], summary: 'Candidate.', gaps: [] }) };
    });
    mocks.verify.mockResolvedValue({ hard: [], soft: [] });
    const started = await runNow(admin, job.id);
    await executeJobRun(started.runId!);
    expect(mocks.verify.mock.calls.some(([input]) => input.url.includes('browse.fyi'))).toBe(false);
    const run = await JobRun.findById(started.runId).lean();
    expect(run?.output?.records[0].values.opportunity_url).toBe('https://next.example/submit');
    // Its return date does not move just because it was suggested again.
    expect(setAside.save).not.toHaveBeenCalled();
  });

  it('bounds failed discovery and waits for the next scheduled check without delivering dead pages', async () => {
    const job = await proposed({ ...DESIGN, skill: 'link_building', schedule: { kind: 'daily', time: '09:00', timezone: 'UTC' } });
    await Job.updateOne({ _id: job.id }, { $set: { status: 'active', nextRunAt: new Date(Date.now() + 86400000) } });
    const values = { ...JSON.parse(GOOD).records[0].values, opportunity_url: 'https://directory.example/missing', relevance_score: 90,
      relevance_evidence: 'A directly relevant gaming directory with a visible free submission flow and exact evidence on the page.',
      strategy_evidence: 'The approved strategy prioritizes games directories that reach this same audience and match the target page.' };
    mocks.chat.mockResolvedValue({ requestId: 'dead', role: 'assistant', costMicros: 0, text: JSON.stringify({ records: [{ values, sources: [values.opportunity_url] }], summary: 'Claimed live.', gaps: [] }) });
    mocks.verify.mockResolvedValue({ hard: ['HTTP 404'], soft: [], missing: true });
    for (let attempt = 0; attempt < 3; attempt++) {
      await Job.updateOne({ _id: job.id }, { $set: { nextRunAt: new Date(Date.now() + 86400000) } });
      const started = await runNow(admin, job.id);
      await executeJobRun(started.runId!);
      const run = await JobRun.findById(started.runId).lean();
      expect(run).toMatchObject({ status: 'completed', outcomeKind: 'research_progress', output: { records: [] } });
      expect(run?.output?.summary).toContain('No link was submitted');
      expect(await LinkOpportunity.countDocuments({ status: 'recommended' })).toBe(0);
      const parent = await Job.findById(job.id).lean();
      expect(parent!.nextRunAt!.getTime() - Date.now()).toBeGreaterThan(0);
      expect(parent!.nextRunAt!.getTime() - Date.now()).toBeLessThanOrEqual(86400000);
      expect(parent!.nextRunAt!.toISOString()).toMatch(/T09:00:00\.000Z$/);
    }
    expect(await LinkOpportunity.countDocuments({ status: 'recommended' })).toBe(0);
    expect(await LinkOpportunity.countDocuments({ status: 'nonexistent' })).toBe(1);
    expect(mocks.verify).toHaveBeenCalledTimes(1);
  });
  it('repairs an incomplete link candidate and retries a paid output limit with more space, not another blind search', async () => {
    const free = { profileId: 'f'.repeat(24), model: 'free-worker', free: true, label: 'Rogly' };
    const paid = { profileId: 'p'.repeat(24), model: 'paid-research', free: false, label: 'Paid', blendedPricePer1M: 0.1 };
    mocks.models.mockResolvedValue([free, paid]);
    mocks.select.mockImplementation(async (_org: string, need: string) => ({ primary: need === 'review' ? paid : free, fallback: null }));
    const job = await proposed({ ...DESIGN, skill: 'link_building', fields: [...DESIGN.fields,
      { key: 'opportunity_url', label: 'Opportunity', type: 'url', required: true, description: '' }] });
    const found = { ...JSON.parse(GOOD).records[0].values, target_url: 'https://playbound.club/games', opportunity_url: 'https://directory.example/submit', relevance_score: 90,
      relevance_evidence: 'A suitable directory with a free submission flow for game discovery communities and a relevant category.',
      strategy_evidence: 'The selected company is a games community whose actual catalog fits the available category in this directory.' };
    let paidAttempts = 0;
    mocks.chat.mockImplementation(async ({ systemPrompt, model }) => {
      if (systemPrompt.startsWith('You check one run')) return { requestId: 'review', role: 'assistant', text: '{"verdict":"pass","notes":"Sourced."}', costMicros: 0 };
      if (model === paid.model && ++paidAttempts === 1) return { requestId: 'limit', role: 'status', text: 'The remote model hit its output token limit before producing text.', failureCategory: 'invalid_response', costMicros: 230000 };
      return { requestId: 'work', role: 'assistant', toolsUsed: ['web_fetch'], costMicros: model === paid.model ? 30000 : 0,
        text: JSON.stringify({ records: [{ values: model === paid.model ? found : { ...found, opportunity_url: undefined, relevance_score: 'unknown' }, sources: [found.opportunity_url] }], summary: 'Investigated the directory candidate.', gaps: [] }) };
    });
    mocks.verify.mockImplementation(async ({ url }) => url ? { hard: [], soft: [] } : { hard: ['The recommendation has no opportunity page address.'], soft: [] });
    const approved = await approveJob(admin, job.id, { completion: 'review' });
    await executeJobRun(approved.dryRunId!);
    const attempts = mocks.chat.mock.calls.filter(([input]) => input.model === paid.model && !input.systemPrompt.startsWith('You check one run'));
    expect(attempts).toHaveLength(2);
    expect(attempts.map(([input]) => input.maxOutputTokensOverride)).toEqual([6000, 8192]);
    expect(attempts[0][0].userText).toContain('Repair the SAME candidate');
    expect(attempts[0][0].userText).toContain('Investigated the directory candidate.');
    expect(attempts[1][0].userText).toBe(attempts[0][0].userText);
    const run = await JobRun.findById(approved.dryRunId).lean();
    expect(run).toMatchObject({ status: 'needs_review', costMicros: 260000 });
    expect(run?.output?.records[0].values.opportunity_url).toBe(found.opportunity_url);
    // The existing paid-review cap still applies after rescue; the repaired fields themselves pass.
    expect(run?.issues.every((issue: { field?: string }) => issue.field === 'review')).toBe(true);
  });
  it('tracks link recommendations through approval and submission with feedback history', async () => {
    mocks.models.mockResolvedValue([{ profileId: 'r'.repeat(24), model: 'gpt-6-sol', free: false, blendedPricePer1M: 0.01 }]);
    const config = { projectId, submissionContact, schedule: { kind: 'daily', time: '09:00', timezone: 'America/Chicago' }, recordsPerRun: 1, country: 'United States', language: 'English', exclusions: '' };
    const created = await createTemplateJob(admin, { companyId, template: 'link_building', config });
    if (!created.ok) throw new Error(created.error);
    mocks.chat.mockImplementation(async (input: { systemPrompt: string }) => input.systemPrompt.startsWith('You check one run')
      ? { requestId: 'r', role: 'assistant', text: '{"verdict":"pass","notes":"Sourced."}', costMicros: 0 }
      : { requestId: 'w', role: 'assistant', text: JSON.stringify({ records: [{ values: { strategic_reason: 'A new page needs authority.', strategy_evidence: 'The games page is a newly launched priority page in the approved brief and currently has no directory citations.', opportunity_url: 'https://directory.example.org/submit', opportunity_type: 'Foundational web directory listing', relevance_score: 7, relevance_evidence: 'The directory exclusively catalogs video games and is used by players searching for games and community servers.', estimated_authority: 'Medium estimate', authority_basis: 'Indexed and used by peers.', target_keywords: ['games'], target_url: 'https://playbound.club/games', anchor_text: 'PlayBound games', submission_copy: 'A useful directory description.', requirements: 'Free account.', link_attribute: 'unknown', quality_risk: 'Relevant and moderated.', confidence: 'Medium', next_action: 'Submit the listing.' }, sources: ['https://directory.example.org/submit'] }], summary: 'Found one.', gaps: [] }), costMicros: 0 });

    const approved = await approveJob(admin, created.job.id, { completion: 'review' });
    expect(approved.ok && approved.job).toMatchObject({
      status: 'testing',
      runs: [{ status: 'running', progressState: { stage: 'preparing', percent: 5, label: 'Preparing the dry run' } }],
    });
    expect((await getJob(admin, created.job.id))?.runs[0].progressState).toMatchObject({ stage: 'preparing', percent: 5, label: 'Preparing the dry run' });
    await executeJobRun(approved.dryRunId!);
    let view = await getJob(admin, created.job.id);
    expect(view).toMatchObject({ status: 'ready' });
    expect(view?.nextRunAt).not.toBeNull();
    expect(view?.opportunities).toHaveLength(1);
    expect(view?.opportunities[0]).toMatchObject({ status: 'recommended', opportunityUrl: 'https://directory.example.org/submit' });
    expect(view?.runs[0].progressState).toMatchObject({ stage: 'complete', percent: 100, label: 'Ready for review' });

    await decideRun(admin, created.job.id, approved.dryRunId!, 'accept', 'Good fit');
    view = await getJob(admin, created.job.id);
    expect(view?.opportunities[0].status).toBe('approved');
    const moved = await updateLinkOpportunity(admin, created.job.id, view!.opportunities[0].id, { status: 'submitted', liveLinkUrl: 'https://directory.example.org/listing/playbound' });
    expect(moved).toEqual({ ok: true });
    expect(await LinkOpportunity.findById(view!.opportunities[0].id).lean()).toMatchObject({ status: 'submitted', note: 'Good fit', liveLinkUrl: 'https://directory.example.org/listing/playbound' });
    expect(await verifyLinkOpportunity(view!.opportunities[0].id)).toBe('found');
    expect((await getJob(admin, created.job.id))?.submittedSites).toMatchObject([{ state: 'Active', url: 'https://directory.example.org/listing/playbound' }]);
    expect(await LinkOpportunity.findById(view!.opportunities[0].id).lean()).toMatchObject({ status: 'live', verificationMessage: expect.stringContaining('found') });
  });

  it('switches an approved job between waiting for review and counting automatically, for managers only', async () => {
    const config = { projectId, submissionContact, schedule: { kind: 'daily' as const, time: '09:00', timezone: 'UTC' }, recordsPerRun: 1, country: 'United States', language: 'English', exclusions: '' };
    const created = await createTemplateJob(admin, { companyId, template: 'link_building', config });
    if (!created.ok) throw new Error(created.error);
    await Job.updateOne({ _id: created.job.id }, { $set: { status: 'proposed' } });
    expect(await setJobCompletion(admin, created.job.id, 'automatic')).toMatchObject({ ok: false, status: 409 });
    await Job.updateOne({ _id: created.job.id }, { $set: { status: 'active', completion: 'review' } });
    expect(await setJobCompletion(admin, created.job.id, 'automatic')).toMatchObject({ ok: true, job: { completion: 'automatic' } });
    expect(await setJobCompletion(admin, created.job.id, 'sometimes')).toMatchObject({ ok: false, status: 400 });
    expect(await setJobCompletion({ ...admin, role: 'User' }, created.job.id, 'review')).toMatchObject({ ok: false, status: 403 });
    expect((await Job.findById(created.job.id).lean())?.completion).toBe('automatic');
  });

  it('renames a job for managers only, with a sensible name, and records it', async () => {
    const config = { projectId, submissionContact, schedule: { kind: 'daily' as const, time: '09:00', timezone: 'UTC' }, recordsPerRun: 1, country: 'United States', language: 'English', exclusions: '' };
    const created = await createTemplateJob(admin, { companyId, template: 'link_building', config });
    if (!created.ok) throw new Error(created.error);
    const before = created.job.design?.title;
    expect(before).toBeTruthy();

    expect(await renameJob(admin, created.job.id, '  Frugal   Gambler backlinks  ')).toMatchObject({ ok: true, job: { design: { title: 'Frugal Gambler backlinks' } } });
    expect((await Job.findById(created.job.id).lean())?.events?.some((e) => e.action === 'renamed' && e.note === 'Frugal Gambler backlinks')).toBe(true);
    expect((await getJob(admin, created.job.id))?.design?.skill).toBe('link_building');

    expect(await renameJob(admin, created.job.id, 'ab')).toMatchObject({ ok: false, status: 400 });
    expect(await renameJob(admin, created.job.id, 'x'.repeat(121))).toMatchObject({ ok: false, status: 400 });
    expect(await renameJob(admin, created.job.id, 42)).toMatchObject({ ok: false, status: 400 });
    expect(await renameJob({ ...admin, role: 'User' }, created.job.id, 'A fine name')).toMatchObject({ ok: false, status: 403 });
    expect(await renameJob(admin, 'not-an-id', 'A fine name')).toMatchObject({ ok: false, status: 404 });
    expect((await getJob(admin, created.job.id))?.design?.title).toBe('Frugal Gambler backlinks');
  });

  it('keeps recurring link building scheduled while earlier recommendations await review', async () => {
    mocks.models.mockResolvedValue([{ profileId: 'r'.repeat(24), model: 'gpt-6-sol', free: false, blendedPricePer1M: 0.01 }]);
    const config = { projectId, submissionContact, schedule: { kind: 'daily' as const, time: '09:00', timezone: 'UTC' }, recordsPerRun: 1, country: 'United States', language: 'English', exclusions: '' };
    const created = await createTemplateJob(admin, { companyId, template: 'link_building', config });
    if (!created.ok) throw new Error(created.error);
    mocks.chat.mockImplementation(async (input: { systemPrompt: string }) => input.systemPrompt.startsWith('You check one run')
      ? { requestId: 'r', role: 'assistant', text: '{"verdict":"pass","notes":"Sourced."}', costMicros: 0 }
      : { requestId: 'w', role: 'assistant', text: JSON.stringify({ records: [{ values: { strategic_reason: 'The priority page needs relevant citations.', strategy_evidence: 'The approved brief identifies the games page as a priority and the named directory has a matching video-game category.', opportunity_url: 'https://directory.example.org/submit', opportunity_type: 'Directory', relevance_score: 90, relevance_evidence: 'The directory exclusively catalogs video games and is used by players searching for games and community servers.', estimated_authority: 'Medium estimate', authority_basis: 'Indexed and used by peers.', target_keywords: ['games'], target_url: 'https://playbound.club/games', anchor_text: 'PlayBound games', submission_copy: 'A useful directory description.', requirements: 'Free account.', link_attribute: 'unknown', quality_risk: 'Relevant and moderated.', confidence: 'Medium', next_action: 'Submit the listing.' }, sources: ['https://directory.example.org/submit'] }], summary: 'Found one.', gaps: [] }), costMicros: 0 });

    const approved = await approveJob(admin, created.job.id, { completion: 'review' });
    await executeJobRun(approved.dryRunId!);
    const sample = await JobRun.findById(approved.dryRunId).lean();
    expect(sample?.status).toBe('needs_review');
    await Job.updateOne({ _id: created.job.id }, { $set: { nextRunAt: new Date('2026-10-01T09:00:00Z') } });

    const claimed = await claimDueJobRuns(new Date('2026-10-01T10:00:00Z'));
    expect(claimed).toHaveLength(1);
    expect(await JobRun.countDocuments({ jobId: created.job.id })).toBe(2);
    expect(await JobRun.findById(approved.dryRunId).lean()).toMatchObject({ status: 'needs_review' });
  });

  it('only managers approve; approval fixes completion and budget and starts one dry run', async () => {
    const job = await proposed();
    expect(await approveJob(member, job.id, { completion: 'review' })).toMatchObject({ ok: false, status: 403 });
    const [a, b] = await Promise.all([approveJob(admin, job.id, { completion: 'review' }), approveJob(admin, job.id, { completion: 'review' })]);
    expect([a.ok, b.ok].sort()).toEqual([false, true]);
    expect(await JobRun.countDocuments({ dryRun: true })).toBe(1);
    expect(await getJob(admin, job.id)).toMatchObject({ status: 'testing', completion: 'review' });
  });

  it('a clean dry run waits for review; accepting it finishes a one-off job kept in Nucleas', async () => {
    const job = await proposed();
    const approved = await approveJob(admin, job.id, { completion: 'automatic' });
    await executeJobRun(approved.dryRunId!);
    let view = await getJob(admin, job.id);
    expect(view?.runs[0]).toMatchObject({ dryRun: true, status: 'needs_review', issues: [], review: { verdict: 'pass' }, costMicros: 400 });
    expect(view?.runs[0].output?.records[0].values.name).toBe('Deadlock');
    expect(mocks.chat.mock.calls[0][0]).toMatchObject({ toolProfile: 'full', forceToolLoop: true, model: 'Qwen/Qwen2.5-Coder-14B-Instruct-AWQ' });

    const decided = await decideRun(admin, job.id, approved.dryRunId!, 'accept');
    view = decided.ok ? decided.job : null;
    expect(view).toMatchObject({ status: 'done' });
    expect(view?.runs[0].status).toBe('completed');
  });

  it('rejecting the sample sends the job back to its design', async () => {
    const job = await proposed();
    const approved = await approveJob(admin, job.id, { completion: 'review' });
    await executeJobRun(approved.dryRunId!);
    const decided = await decideRun(admin, job.id, approved.dryRunId!, 'reject', 'Wrong game');
    expect(decided.ok && decided.job.status).toBe('proposed');
  });
});

describe('real runs', () => {
  it('recovers Voice output without a records wrapper and keeps it for human review', async () => {
    await Client.updateOne({ _id: companyId }, { $unset: { domain: '' } });
    const created = await createTemplateJob(admin, { companyId, template: 'brand_voice', config: {} });
    if (!created.ok) throw new Error(created.error);
    const approved = await approveJob(admin, created.job.id, { completion: 'automatic' });
    mocks.chat.mockResolvedValueOnce({ role: 'assistant', text: JSON.stringify({ brand_profile: { positioning: { primary: 'Practical game discovery.' }, audienceRelationship: { style: 'Fellow players' }, rhetoricalPatterns: ['Start with a concrete reason to play.'] }, sources: ['https://playbound.club/'] }), costMicros: 0 });
    await executeJobRun(approved.dryRunId!);
    expect((await getJob(admin, created.job.id))?.runs[0]).toMatchObject({ status: 'needs_review', issues: [], output: { records: [{ values: { brand_profile: { positioning: { primary: 'Practical game discovery.' } } } }] } });
    expect(mocks.chat.mock.calls[0][0].maxOutputTokensOverride).toBe(6000);
  });

  it('gives a Voice no spending cap, and still caps other jobs', async () => {
    await Client.updateOne({ _id: companyId }, { $unset: { domain: '' } });
    const created = await createTemplateJob(admin, { companyId, template: 'brand_voice', config: {} });
    if (!created.ok) throw new Error(created.error);
    const approved = await approveJob(admin, created.job.id, { completion: 'review' });
    expect(approved).toMatchObject({ ok: true });
    mocks.chat.mockResolvedValueOnce({ role: 'assistant', text: JSON.stringify({ brand_profile: { positioning: { primary: 'Practical game discovery.' }, audienceRelationship: { style: 'Fellow players' }, rhetoricalPatterns: ['Start with a concrete reason to play.'] }, sources: ['https://playbound.club/'] }), costMicros: 5_000_000 });
    await executeJobRun(approved.dryRunId!);
    const run = (await getJob(admin, created.job.id))?.runs[0];
    expect(run?.status).toBe('needs_review');
    expect(run?.error ?? '').not.toContain('monthly budget');
  });

  it('gives a Marketing plan no spending cap either', async () => {
    const created = await createTemplateJob(admin, { companyId, template: 'marketing_plan', config: { companyName: 'PlayBound' } });
    if (!created.ok) throw new Error(created.error);
    expect(await approveJob(admin, created.job.id, { completion: 'review' })).toMatchObject({ ok: true });
  });

  it('never schedules Voice or Marketing overview, even with legacy recurring settings', async () => {
    for (const template of ['brand_voice', 'marketing_plan'] as const) {
      const created = await createTemplateJob(admin, { companyId, template, config: { companyName: 'PlayBound' } });
      if (!created.ok) throw new Error(created.error);
      await Job.updateOne({ _id: created.job.id }, { $set: { 'design.schedule': { kind: 'daily', time: '09:00', timezone: 'UTC' }, status: 'active', nextRunAt: new Date(0) } });
    }
    expect(await claimDueJobRuns()).toEqual([]);
    const job = await Job.findOne({ 'design.skill': 'brand_voice' });
    await Job.updateOne({ _id: job!._id }, { $set: { status: 'proposed' } });
    expect(await approveJob(admin, String(job!._id), { completion: 'automatic' })).toMatchObject({ ok: true, job: { completion: 'review', design: { schedule: { kind: 'once' } } } });
  });

  it.each([[false, true], [true, true], [false, false]])('plans coverage, delegates, edits and verifies content (existing responsibility: %s, approved Voice: %s)', async (responsibility, approvedVoice) => {
    const persona = 'Write like a fellow player: practical, specific, and clear about what makes each game worth trying.';
    if (approvedVoice) expect(await updateBrandVoice(admin, companyId, { persona, examples: '', status: 'approved', revision: 0 })).toMatchObject({ ok: true });
    const source = 'Deadlock has an official release date of 2026-03-01. This listing describes its release, not a first-hand review.';
    research.pages.mockImplementation(async (urls: string[]) => urls.map(url => ({ url, status: 'opened', text: source, checkedAt: new Date().toISOString() })));
    mocks.select.mockImplementation(async (_org: string, need: string, level: string, options?: { editorial?: boolean }) => ({ primary: { profileId: 'a'.repeat(24), model: need === 'plan' || need === 'review' || options?.editorial ? 'paid-editor' : 'free-researcher', free: !(need === 'plan' || need === 'review' || options?.editorial) }, fallback: null }));
    mocks.chat.mockImplementation(async (input: { systemPrompt: string; userText: string }) => {
      let text = GOOD.replace('https://store.example/deadlock', 'https://store.steampowered.com/app/1422450/Deadlock/');
      if (input.systemPrompt.startsWith('Choose a concrete research method')) text = JSON.stringify({ source: 'Official release notes', discovery: 'Find the official game listing.', verification: 'Open and quote release details.', pivot: 'Inspect the publisher site.' });
      else if (input.systemPrompt.startsWith('Independently review')) text = JSON.stringify({ verdict: 'pass', notes: 'Supported release facts.', allMaterialClaimsChecked: true,
        claims: [{ claim: 'Deadlock has an official release date of 2026-03-01.', subject: 'Deadlock', sourceId: 'page-1', quote: source, scope: 'Release date in the official listing.', kind: 'fact', verdict: 'supported', reason: 'The listing gives this date.' }],
        coverage: ['name', 'release_date', ...(responsibility ? ['agreement-standard', 'agreement-check-1'] : [])].map(id => ({ id, status: 'supported', reason: 'The field is supported by the listing.' })),
        editorial: { depth: true, originality: true, voice: true, honestExperience: true, notes: 'Facts distinguished from observations.' },
      });
      return { role: 'assistant', text, costMicros: 100, toolsUsed: ['web_fetch'], requestId: 'quality' };
    });
    const job = await proposed({ ...DESIGN, category: responsibility ? 'research' : 'content' });
    if (responsibility) {
      const responsibilityId = new Types.ObjectId();
      await WorkBudget.create({ organizationId: org, responsibilityId, jobId: job.id, limitMicros: 2e6 });
      await Job.updateOne({ _id: job.id }, { $set: { responsibilityId, workAgreement: { mode: 'once', outcome: 'Improve the release information.', standard: 'Retain the exact release date and evidence.', gates: ['Check the original release listing.'] } } });
    }
    const approved = await approveJob(admin, job.id, { completion: 'review' });
    await executeJobRun(approved.dryRunId!);
    const calls = mocks.chat.mock.calls.map(([input]) => input);
    const planner = calls.find(input => input.systemPrompt.startsWith('Choose a concrete research method'));
    expect(planner).toBeTruthy();
    expect(calls.filter(input => input.model === 'free-researcher' && input.userText.includes('Research only this requirement:'))).toHaveLength(responsibility ? 3 : 2);
    const editor = calls.find(input => input.systemPrompt.includes('You are the content editor'));
    expect(editor).toMatchObject({ model: 'paid-editor', toolProfile: 'none' });
    if (approvedVoice) expect(editor.userText).toContain(persona);
    const reviewer = calls.find(input => input.systemPrompt.startsWith('Independently review'));
    expect(reviewer.userText).toContain(approvedVoice ? persona : 'No approved company Voice');
    expect(reviewer.userText).toContain('Content and Marketing share responsibility');
    expect(reviewer.userText).toContain(source);
    if (responsibility) {
      expect(reviewer.userText).toContain('Check the original release listing.');
      expect(reviewer.userText).toContain('Required standard: Retain the exact release date and evidence.');
    }
    const saved = await JobRun.findById(approved.dryRunId!).lean();
    expect(saved?.quality).toMatchObject({ status: approvedVoice ? 'ready' : 'incomplete', claims: [{ quoteMatched: true, subject: 'Deadlock' }] });
    if (!approvedVoice) expect(saved?.issues).toEqual(expect.arrayContaining([expect.objectContaining({field:'brand_voice'})]));
    expect(saved?.output?.records).toHaveLength(1);
  });

  it('tracks a VPS Company Overview as a durable background job', async () => {
    const overview = await PropertyOverview.create({ organizationId: org, companyId: new Types.ObjectId(companyId), rootUrl: 'https://playbound.club/', status: 'queued' });
    const linked = await createPropertyOverviewJob({ organizationId: org, companyId: new Types.ObjectId(companyId), userId: admin.userId, companyName: 'Playbound.club', overviewId: overview._id, rootUrl: overview.rootUrl });
    await PropertyOverview.updateOne({ _id: overview._id }, { $set: { jobId: linked.jobId, runId: linked.runId } });
    await startPropertyOverviewJob(linked);

    await updatePropertyOverviewJob({ ...linked, message: 'Archived 25 of 100 discovered pages…', processed: 25, discovered: 100 });
    expect(await JobRun.findById(linked.runId).lean()).toMatchObject({ status: 'running', progressState: { stage: 'researching', percent: 31 } });

    await completePropertyOverviewJob({ ...linked, rootUrl: overview.rootUrl, pageCount: 100, edgeCount: 450, issueCount: 12, templates: 4, orphanPages: 3 });
    expect(await Job.findById(linked.jobId).lean()).toMatchObject({ status: 'done', design: { skill: 'property_overview' } });
    expect(await JobRun.findById(linked.runId).lean()).toMatchObject({ status: 'completed', output: { records: [{ values: { pages_archived: 100, internal_links: 450, seo_findings: 12, templates: 4, orphan_pages: 3 } }] }, progressState: { percent: 100 } });
  });

  it('keeps Company Overview jobs queued while the VPS worker is busy and starts them oldest first', async () => {
    const previousUrl = process.env.NUCLEAS_EXECUTION_WORKER_URL;
    const previousToken = process.env.NUCLEAS_EXECUTION_WORKER_TOKEN;
    process.env.NUCLEAS_EXECUTION_WORKER_URL = 'https://worker.nucleas.app';
    process.env.NUCLEAS_EXECUTION_WORKER_TOKEN = 'x'.repeat(64);
    try {
      const firstOverview = await PropertyOverview.create({ organizationId: org, companyId: new Types.ObjectId(companyId), rootUrl: 'https://playbound.club/', status: 'queued', progress: 'Queued', createdAt: new Date('2026-10-01T10:00:00Z') });
      const firstJob = await createPropertyOverviewJob({ organizationId: org, companyId: new Types.ObjectId(companyId), userId: admin.userId, companyName: 'Playbound.club', overviewId: firstOverview._id, rootUrl: firstOverview.rootUrl });
      await PropertyOverview.updateOne({ _id: firstOverview._id }, { $set: { jobId: firstJob.jobId, runId: firstJob.runId } });
      const secondOverview = await PropertyOverview.create({ organizationId: org, companyId: new Types.ObjectId(companyId), rootUrl: 'https://frugalgambler.club/', status: 'queued', progress: 'Queued', createdAt: new Date('2026-10-01T10:01:00Z') });
      const secondJob = await createPropertyOverviewJob({ organizationId: org, companyId: new Types.ObjectId(companyId), userId: admin.userId, companyName: 'Frugal Gambler', overviewId: secondOverview._id, rootUrl: secondOverview.rootUrl });
      await PropertyOverview.updateOne({ _id: secondOverview._id }, { $set: { jobId: secondJob.jobId, runId: secondJob.runId } });

      const busyFetch = vi.fn(async () => new Response(JSON.stringify({ error: 'A property crawl is already running.' }), { status: 429 }));
      expect(await processPropertyOverviewQueue({ fetchImpl: busyFetch })).toBe('busy');
      expect(await PropertyOverview.findById(firstOverview._id).lean()).toMatchObject({ status: 'queued', progress: expect.stringContaining('waiting') });
      expect(await PropertyOverview.findById(secondOverview._id).lean()).toMatchObject({ status: 'queued' });
      expect(await JobRun.findById(firstJob.runId).lean()).toMatchObject({ status: 'running', leaseOwner: 'queue:property-overview' });

      const acceptedFetch = vi.fn(async () => new Response(JSON.stringify({ accepted: true }), { status: 202 }));
      expect(await processPropertyOverviewQueue({ fetchImpl: acceptedFetch })).toBe('started');
      expect(await PropertyOverview.findById(firstOverview._id).lean()).toMatchObject({ status: 'crawling' });
      expect(await PropertyOverview.findById(secondOverview._id).lean()).toMatchObject({ status: 'queued' });
      expect(await JobRun.findById(firstJob.runId).lean()).toMatchObject({ status: 'running', leaseOwner: 'vps:property-overview' });
    } finally {
      if (previousUrl === undefined) delete process.env.NUCLEAS_EXECUTION_WORKER_URL;
      else process.env.NUCLEAS_EXECUTION_WORKER_URL = previousUrl;
      if (previousToken === undefined) delete process.env.NUCLEAS_EXECUTION_WORKER_TOKEN;
      else process.env.NUCLEAS_EXECUTION_WORKER_TOKEN = previousToken;
    }
  });

  it('claims a due recurring job once and advances its next run', async () => {
    const id = await ready({ ...DESIGN, schedule: { kind: 'daily', time: '09:00', timezone: 'UTC' } });
    await Job.updateOne({ _id: id }, { $set: { nextRunAt: new Date('2026-09-30T09:00:00Z') } });

    const first = await claimDueJobRuns(new Date('2026-09-30T10:00:00Z'));
    const second = await claimDueJobRuns(new Date('2026-09-30T10:00:00Z'));

    expect(first).toHaveLength(1);
    expect(second).toHaveLength(0);
    expect(await Job.findById(id).lean()).toMatchObject({ status: 'active', nextRunAt: new Date('2026-10-01T09:00:00Z') });
  });

  it('leases one executor at a time and reclaims only expired work', async () => {
    const job = await Job.create({ organizationId: org, companyId: new Types.ObjectId(companyId), createdByUserId: new Types.ObjectId(admin.userId), status: 'active', request: 'Test durable execution ownership' });
    const startedAt = new Date();
    const run = await JobRun.create({ organizationId: org, jobId: job._id, companyId: new Types.ObjectId(companyId), status: 'running', dryRun: false, startedAt, ...initialRunLease(undefined, startedAt) });

    const first = await claimJobRunExecution(String(run._id));
    expect(first).not.toBeNull();
    expect(await claimJobRunExecution(String(run._id))).toBeNull();
    expect(await heartbeatJobRun(run._id, first!.owner, { text: 'Still working', milestone: { stage: 'researching', percent: 25 } })).toBe(true);
    expect(await JobRun.findById(run._id).lean()).toMatchObject({ attempt: 1, leaseOwner: first!.owner, progressState: { percent: 25 } });

    await JobRun.updateOne({ _id: run._id }, { $set: { leaseExpiresAt: new Date(Date.now() - 1) } });
    const recovered = await claimJobRunExecution(String(run._id));
    expect(recovered?.owner).not.toBe(first!.owner);
    expect(await JobRun.findById(run._id).lean()).toMatchObject({ attempt: 2, progress: expect.arrayContaining(['Recovered an interrupted run']) });
  });

  async function ready(design: JobDesign) {
    const job = await proposed(design);
    const approved = await approveJob(admin, job.id, { completion: 'automatic' });
    await executeJobRun(approved.dryRunId!);
    await decideRun(admin, job.id, approved.dryRunId!, 'accept');
    return job.id;
  }

  it('automatic runs complete only when every check passes; otherwise they wait for review', async () => {
    const id = await ready({ ...DESIGN, schedule: { kind: 'daily', time: '09:00' } });
    expect((await getJob(admin, id))?.status).toBe('ready');

    const clean = await runNow(admin, id);
    await executeJobRun(clean.runId!);
    expect((await getJob(admin, id))?.runs[0].status).toBe('completed');

    // A record without a source and with a bad date fails the checks: it waits for a person.
    mocks.chat.mockImplementation(async (input: { systemPrompt: string }) =>
      input.systemPrompt.startsWith('You check one run')
        ? { requestId: 'r', role: 'assistant', text: '{"verdict":"pass","notes":"ok"}', costMicros: 0 }
        : { requestId: 'w', role: 'assistant', text: JSON.stringify({ records: [{ values: { name: 'Deadlock', release_date: 'soon' }, sources: [] }], summary: '', gaps: [] }), costMicros: 0 }
    );
    const dirty = await runNow(admin, id);
    await executeJobRun(dirty.runId!);
    const run = (await getJob(admin, id))?.runs[0];
    expect(run?.status).toBe('needs_review');
    expect(run?.issues.map((i) => i.problem)).toEqual(['Release date is not a valid date.', 'No source link for this record.']);
  });

  it('earlier results are shown to later runs so repeating jobs do not redo work', async () => {
    const id = await ready({ ...DESIGN, schedule: { kind: 'daily' } });
    const run = await runNow(admin, id);
    await executeJobRun(run.runId!);
    const second = await runNow(admin, id);
    await executeJobRun(second.runId!);
    const lastWorkCall = mocks.chat.mock.calls.filter((c) => !(c[0] as { systemPrompt: string }).systemPrompt.startsWith('You check one run')).at(-1)![0] as { userText: string };
    expect(lastWorkCall.userText).toContain('Already done (do not repeat)');
    expect(lastWorkCall.userText).toContain('Deadlock');
  });

  it('refuses to run a delivery method that still needs its setup, and no longer stops a run over a per-responsibility budget', async () => {
    const needsSetup = await ready({ ...DESIGN, schedule: { kind: 'daily' }, delivery: { method: 'intake_endpoint', detail: 'Signed endpoint', setupSteps: ['Merge the pull request adding /api/nucleas/intake'] } });
    expect(await runNow(admin, needsSetup)).toMatchObject({ ok: false, status: 409, error: expect.stringContaining('Merge the pull request') });

    const id = await ready({ ...DESIGN, schedule: { kind: 'daily' } });
    await Job.updateOne({ _id: id }, { $set: { monthlyBudgetMicros: 100 } });
    const run = await runNow(admin, id);
    await executeJobRun(run.runId!);
    // Spending is limited only by the organization's monthly budget.
    expect((await getJob(admin, id))?.runs[0]?.error ?? '').not.toContain('monthly budget');
  });

  it('the sweep fails runs and designs stuck for too long', async () => {
    await Job.collection.insertOne({ organizationId: org, companyId: new Types.ObjectId(companyId), createdByUserId: new Types.ObjectId(admin.userId), status: 'designing', request: 'x'.repeat(20), updatedAt: new Date(Date.now() - 3600_000), createdAt: new Date() });
    const sampleJob = await Job.collection.insertOne({ organizationId: org, companyId: new Types.ObjectId(companyId), createdByUserId: new Types.ObjectId(admin.userId), status: 'testing', request: 'x'.repeat(20), updatedAt: new Date(), createdAt: new Date() });
    await JobRun.collection.insertOne({ organizationId: org, jobId: sampleJob.insertedId, companyId: new Types.ObjectId(companyId), status: 'running', dryRun: true, startedAt: new Date(Date.now() - 3600_000), updatedAt: new Date(Date.now() - 3600_000), createdAt: new Date(Date.now() - 3600_000) });
    expect(await sweepJobs()).toEqual({ runsFailed: 1, designsFailed: 1 });
    expect(await Job.findById(sampleJob.insertedId).lean()).toMatchObject({ status: 'proposed' });
    expect(await JobRun.findOne({ jobId: sampleJob.insertedId }).lean()).toMatchObject({ status: 'failed', error: expect.stringContaining('stopped reporting progress'), progressState: { percent: 100 } });
  });

  it('removes oversized partial crawl data before failing an expired Company Overview', async () => {
    const companyObjectId = new Types.ObjectId(companyId);
    const job = await Job.create({ organizationId: org, companyId: companyObjectId, createdByUserId: new Types.ObjectId(admin.userId), status: 'active', request: 'Generate a Company Overview report.', updatedAt: new Date(), createdAt: new Date() });
    const overview = await PropertyOverview.create({ organizationId: org, companyId: companyObjectId, jobId: job._id, rootUrl: 'https://playbound.club/', status: 'crawling' });
    const run = await JobRun.create({ organizationId: org, jobId: job._id, companyId: companyObjectId, propertyOverviewId: overview._id, status: 'running', dryRun: false, startedAt: new Date(), ...initialRunLease('vps:property-overview'), leaseExpiresAt: new Date(Date.now() - 1) });
    await PropertyOverview.updateOne({ _id: overview._id }, { $set: { runId: run._id } });
    await PropertyPage.create({ overviewId: overview._id, organizationId: org, companyId: companyObjectId, url: 'https://playbound.club/page', routePattern: '/page', fetchedAt: new Date(), htmlSnapshot: '<html>large snapshot</html>' });

    expect(await sweepJobs()).toMatchObject({ runsFailed: 1 });
    expect(await PropertyPage.countDocuments({ overviewId: overview._id })).toBe(0);
    expect(await PropertyOverview.findById(overview._id).lean()).toMatchObject({ status: 'failed', error: expect.stringContaining('stopped reporting progress') });
  });

  it('keeps the last Company Overview until its successful replacement is finalized', async () => {
    const companyObjectId = new Types.ObjectId(companyId);
    const previous = await PropertyOverview.create({ organizationId: org, companyId: companyObjectId, rootUrl: 'https://playbound.club/', status: 'complete', completedAt: new Date() });
    await PropertyPage.create({ overviewId: previous._id, organizationId: org, companyId: companyObjectId, url: 'https://playbound.club/old', routePattern: '/old', fetchedAt: new Date() });
    const replacement = await PropertyOverview.create({ organizationId: org, companyId: companyObjectId, rootUrl: 'https://playbound.club/', status: 'crawling' });
    await PropertyPage.create({ overviewId: replacement._id, organizationId: org, companyId: companyObjectId, url: 'https://playbound.club/new', routePattern: '/new', fetchedAt: new Date() });

    expect(await PropertyOverview.exists({ _id: previous._id })).toBeTruthy();
    await replaceCompanyOverview({ overviewId: replacement._id, organizationId: org, companyId: companyObjectId, completion: { completedAt: new Date(), progress: 'Complete', pageCount: 1, edgeCount: 0, issueCount: 0, clusters: [], summary: {} } });

    expect(await PropertyOverview.exists({ _id: previous._id })).toBeNull();
    expect(await PropertyPage.exists({ overviewId: previous._id })).toBeNull();
    expect(await PropertyOverview.findById(replacement._id).lean()).toMatchObject({ status: 'complete', pageCount: 1 });
    expect(await PropertyPage.exists({ overviewId: replacement._id })).toBeTruthy();
  });

  it('cancels and removes an active Company Overview when its job is paused and archived', async () => {
    vi.stubEnv('NUCLEAS_EXECUTION_WORKER_URL', 'https://worker.nucleas.app');
    vi.stubEnv('NUCLEAS_EXECUTION_WORKER_TOKEN', 'test-worker-token');
    const overview = await PropertyOverview.create({ organizationId: org, companyId: new Types.ObjectId(companyId), rootUrl: 'https://playbound.club/', status: 'queued' });
    const linked = await createPropertyOverviewJob({ organizationId: org, companyId: new Types.ObjectId(companyId), userId: admin.userId, companyName: 'Playbound.club', overviewId: overview._id, rootUrl: overview.rootUrl });
    await PropertyOverview.updateOne({ _id: overview._id }, { $set: { jobId: linked.jobId, runId: linked.runId } });
    await startPropertyOverviewJob(linked);
    await PropertyPage.create({ overviewId: overview._id, organizationId: org, companyId: new Types.ObjectId(companyId), url: 'https://playbound.club/partial', routePattern: '/partial', fetchedAt: new Date() });
    const worker = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ cancelled: true }), { status: 202 }));

    expect(await pauseJob(admin, String(linked.jobId))).toMatchObject({ ok: true, job: { status: 'paused' } });
    expect(await PropertyOverview.findById(overview._id)).toBeNull();
    expect(await PropertyPage.exists({ overviewId: overview._id })).toBeNull();
    expect(await JobRun.findById(linked.runId).lean()).toMatchObject({ status: 'failed', error: expect.stringContaining('paused') });
    expect(String(worker.mock.calls[0]?.[0])).toContain(`/v1/property-crawls/${overview._id}`);
    expect(worker.mock.calls[0]?.[1]).toMatchObject({ method: 'DELETE' });
    expect(await archiveJob(admin, String(linked.jobId))).toMatchObject({ ok: true, job: { status: 'archived' } });
    worker.mockRestore();
    vi.unstubAllEnvs();
  });

  it('uses the explicit lease instead of unrelated document updates when reconciling runs', async () => {
    const sampleJob = await Job.collection.insertOne({ organizationId: org, companyId: new Types.ObjectId(companyId), createdByUserId: new Types.ObjectId(admin.userId), status: 'active', request: 'x'.repeat(20), updatedAt: new Date(), createdAt: new Date() });
    const live = await JobRun.create({ organizationId: org, jobId: sampleJob.insertedId, companyId: new Types.ObjectId(companyId), status: 'running', dryRun: false, startedAt: new Date(Date.now() - 3600_000), ...initialRunLease('worker:live') });
    const expired = await JobRun.create({ organizationId: org, jobId: sampleJob.insertedId, companyId: new Types.ObjectId(companyId), status: 'running', dryRun: false, startedAt: new Date(), ...initialRunLease('worker:gone'), leaseExpiresAt: new Date(Date.now() - 1) });

    expect(await sweepJobs()).toMatchObject({ runsFailed: 1 });
    expect(await JobRun.findById(live._id).lean()).toMatchObject({ status: 'running' });
    expect(await JobRun.findById(expired._id).lean()).toMatchObject({ status: 'failed', progressState: { label: 'Worker lease expired' } });
  });

  it('recovers a context-window rejection with a compact evidence-only request', async () => {
    const job = await proposed();
    let workCalls = 0;
    mocks.chat.mockImplementation(async (input: { systemPrompt: string }) => {
      if (input.systemPrompt.startsWith('You check one run')) return { requestId: 'r', role: 'assistant', text: '{"verdict":"pass","notes":"Sourced."}', costMicros: 0 };
      workCalls += 1;
      return workCalls === 1
        ? { requestId: 'failed', role: 'status', text: "The model rejected the request because it exceeded that deployment’s context window. Rogly returned HTTP 400: maximum context length is 9216 tokens.", costMicros: 0 }
        : { requestId: 'compact', role: 'assistant', text: GOOD, costMicros: 0 };
    });

    const approved = await approveJob(admin, job.id, { completion: 'review' });
    await executeJobRun(approved.dryRunId!);

    expect((await getJob(admin, job.id))?.runs[0]).toMatchObject({ status: 'needs_review', progressState: { percent: 100 } });
    const compact = mocks.chat.mock.calls[1][0] as { forcePlain: boolean; forceToolLoop: boolean; includeRepoTools: boolean; toolProfile: string; maxOutputTokensOverride: number };
    expect(compact).toMatchObject({ forcePlain: true, forceToolLoop: false, includeRepoTools: false, toolProfile: 'none', maxOutputTokensOverride: 1800 });
  });

  it('deletes work during a queued dry run and prevents future scheduling', async () => {
    const job = await proposed();
    const approved = await approveJob(admin, job.id, { completion: 'review' });
    expect(await archiveJob(admin, job.id)).toMatchObject({ ok: true, job: { status: 'archived', nextRunAt: null } });
    expect(await JobRun.findById(approved.dryRunId).lean()).toMatchObject({ status: 'failed', error: expect.stringContaining('deleted') });
    expect(await claimDueJobRuns(new Date(Date.now() + 7 * 86400000))).toHaveLength(0);
    // Deletion is idempotent and the run history remains available.
    expect(await archiveJob(admin, job.id)).toMatchObject({ ok: true, job: { status: 'archived' } });
  });

  it('keeps deleted work stopped when an in-flight design returns', async () => {
    mocks.design.mockImplementationOnce(async () => {
      const designing = await Job.findOne({ companyId, status: 'designing' }).lean();
      expect(await archiveJob(admin, String(designing!._id))).toMatchObject({ ok: true });
      return { ok: true, design: DESIGN, costMicros: 500, model: 'fixture' };
    });
    const created = await createJob(admin, { companyId, request: 'Prepare a catalog research job' });
    if (!created.ok) throw Error(created.error);
    expect(await Job.findById(created.job.id).lean()).toMatchObject({ status: 'archived', designCostMicros: 500 });
    expect(await claimDueJobRuns(new Date(Date.now() + 7 * 86400000))).toHaveLength(0);
  });
});


describe('shared work result editing', () => {
  async function editable() {
    const job = await Job.create({ organizationId: org, companyId, createdByUserId: admin.userId, request: 'Prepare a sourced draft', status: 'active', design: DESIGN });
    const run = await JobRun.create({ organizationId: org, companyId, jobId: job._id, status: 'needs_review', startedAt: new Date(), output: JSON.parse(GOOD), issues: [], review: { verdict: 'pass', notes: 'Original review', model: 'review-model' } });
    return { jobId: String(job._id), runId: String(run._id), revision: 0, changes: [{ record: 0, field: 'name', value: 'Edited Deadlock draft' }] };
  }
  it('retains sources and original review, invalidates old review, and binds approval to the saved revision', async () => {
    const edit = await editable();
    expect(await editWorkResult(admin, edit.jobId, edit)).toMatchObject({ ok: true });
    const run = await JobRun.findById(edit.runId).lean();
    expect(run?.editorRevision).toBe(1);
    expect(run?.output.records[0].sources).toEqual(JSON.parse(GOOD).records[0].sources);
    expect(run?.editHistory[0]).toMatchObject({ revision: 0, review: { verdict: 'pass', notes: 'Original review' } });
    expect(run?.review?.verdict).toBe('fail');
    expect(await editWorkResult(admin, edit.jobId, edit)).toMatchObject({ ok: false, status: 409 });
    expect(await decideRun(admin, edit.jobId, edit.runId, 'accept', undefined, 0)).toMatchObject({ ok: false, status: 409 });
    expect(await decideRun(admin, edit.jobId, edit.runId, 'accept', undefined, 1)).toMatchObject({ ok: true });
    expect((await JobRun.findById(edit.runId).lean())?.status).toBe('completed');
  });
  it('rejects foreign organizations, nonmanagers, invented fields, and invalid required values', async () => {
    const edit = await editable();
    expect(await editWorkResult({ ...admin, organizationId: new Types.ObjectId() }, edit.jobId, edit)).toMatchObject({ ok: false, status: 404 });
    expect(await editWorkResult(member, edit.jobId, edit)).toMatchObject({ ok: false, status: 403 });
    expect(await editWorkResult(admin, edit.jobId, { ...edit, changes: [{ record: 0, field: 'sources', value: 'invented' }] })).toMatchObject({ ok: false, status: 400 });
    expect(await editWorkResult(admin, edit.jobId, { ...edit, changes: [{ record: 0, field: 'name', value: '' }] })).toMatchObject({ ok: false, status: 400 });
    expect((await JobRun.findById(edit.runId).lean())?.editorRevision).toBe(0);
  });
  it('allows only one concurrent save and preserves historical result identity after a decision', async () => {
    const edit = await editable();
    const outcomes = await Promise.all([editWorkResult(admin, edit.jobId, edit), editWorkResult(admin, edit.jobId, edit)]);
    expect(outcomes.filter(o => o.ok)).toHaveLength(1);
    expect(outcomes.filter(o => !o.ok && o.status === 409)).toHaveLength(1);
    for (let i = 0; i < 7; i++) await JobRun.create({ organizationId: org, companyId, jobId: edit.jobId, status: 'completed', startedAt: new Date(Date.now() + i * 1000) });
    const decision = await decideRun(admin, edit.jobId, edit.runId, 'reject', 'Keep the current version', 1);
    expect(decision.ok && decision.job.runs.some(r => r.id === edit.runId && r.status === 'rejected')).toBe(true);
    const list = await listJobs(admin, { companyId });
    expect(list.flatMap(j => j.runs).every(r => r.editHistory === undefined)).toBe(true);
  });
});


describe('work settings and history', () => {
  it('requires renewed approval for a changed schedule and validates local time', async () => {
    const record = await Job.create({ organizationId: org, companyId, createdByUserId: admin.userId, request: 'Prepare a sourced draft', status: 'active', design: DESIGN, nextRunAt: new Date() });
    const change = { title: DESIGN.title, instructions: DESIGN.instructions, schedule: { kind: 'weekly', weekdays: [1,3,5], time: '09:00', timezone: 'America/Chicago' } };
    expect(await editResponsibility(admin, String(record._id), { ...change, schedule: { ...change.schedule, time: '99:99' } })).toMatchObject({ ok: false, status: 400 });
    expect(await editResponsibility(admin, String(record._id), change)).toMatchObject({ ok: true, job: { status: 'proposed', nextRunAt: null, design: { schedule: change.schedule } } });
  });
  it('paginates all run history without returning full outputs or another organization’s records', async () => {
    const record = await Job.create({ organizationId: org, companyId, createdByUserId: admin.userId, request: 'Read history', status: 'active', design: DESIGN });
    await JobRun.insertMany(Array.from({ length: 25 }, () => ({ organizationId: org, companyId, jobId: record._id, status: 'completed', startedAt: new Date(), output: JSON.parse(GOOD) })));
    await JobRun.create({ organizationId: new Types.ObjectId(), companyId, jobId: record._id, status: 'completed', startedAt: new Date(), output: { summary: 'Foreign result' } });
    const context = { params: Promise.resolve({ id: String(record._id) }) };
    const first = await (await runHistory(new NextRequest(`http://localhost/api/os/jobs/${record._id}/runs`), context)).json();
    expect(first.runs).toHaveLength(20); expect(first.runs[0]).not.toHaveProperty('output');
    const second = await (await runHistory(new NextRequest(`http://localhost/api/os/jobs/${record._id}/runs?before=${first.next}`), context)).json();
    expect(second.runs).toHaveLength(5); expect(second.next).toBeNull();
    expect(new Set([...first.runs,...second.runs].map(r => r.id)).size).toBe(25);
    expect(JSON.stringify(first)).not.toContain('Foreign result');
  });
});
