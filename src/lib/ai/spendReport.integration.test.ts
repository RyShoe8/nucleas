import { pendingHolds, reconcileHold } from './pendingHolds';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import mongoose, { Types } from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server-core';
import { AiBudget, AiBudgetReservation, AiRunEvent, AiRun, AiSearchApiUsage } from '@/lib/models/AiControl';
import Project from '@/lib/models/Project';
import Client from '@/lib/models/Client';
import User from '@/lib/models/User';
import { freeChatLedgerProjectId } from '@/lib/ide/freeChat';
import { assistantLedgerProjectId } from '@/lib/ai/company/assistantLedger';
import { getOrgAiSpend, isValidPeriod } from './spendReport';
import { Job, JobRun } from '@/lib/models/Job';
import { CompanyAssistantTurn } from '@/lib/models/CompanyAssistantTurn';
import { BuildRequest } from '@/lib/models/BuildRequest';
import { CompanyPlan } from '@/lib/models/CompanyPlan';
import { AiModelProfile } from '@/lib/models/AiModelProfile';

let replica: MongoMemoryReplSet;
const org = String(new Types.ObjectId());
const ryan = new Types.ObjectId();
const sam = new Types.ObjectId();

beforeAll(async () => {
  replica = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: 'wiredTiger', ip: '127.0.0.1' } });
  await mongoose.connect(replica.getUri('nucleas_spend_test'));
}, 120_000);

afterAll(async () => {
  await mongoose.disconnect();
  await replica?.stop();
});

function run(fields: { projectId: Types.ObjectId; user: Types.ObjectId; costMicros?: number; model?: string; createdAt: string; organizationId?: string; status?: string; cacheReadTokens?: number }) {
  return AiRun.collection.insertOne({
    organizationId: fields.organizationId ?? org,
    projectId: fields.projectId,
    role: 'architect',
    status: fields.status ?? 'completed',
    revision: 1,
    inputDigest: 'x',
    policyDigest: 'y',
    createdByUserId: fields.user,
    model: fields.model ?? 'gpt-5',
    inputTokens: 100,
    outputTokens: 50,
    ...(fields.costMicros === undefined ? {} : { costMicros: fields.costMicros }),
    ...(fields.cacheReadTokens ? { cacheReadTokens: fields.cacheReadTokens } : {}),
    createdAt: new Date(fields.createdAt),
    updatedAt: new Date(fields.createdAt),
  });
}

beforeEach(async () => {
  await Promise.all([BuildRequest.collection.deleteMany({}), CompanyPlan.collection.deleteMany({}), AiRun.deleteMany({}), AiBudgetReservation.deleteMany({}), AiRunEvent.deleteMany({}), AiBudget.deleteMany({}), AiSearchApiUsage.deleteMany({}), Job.collection.deleteMany({}), JobRun.collection.deleteMany({}), CompanyAssistantTurn.collection.deleteMany({}), Project.deleteMany({}), Client.deleteMany({}), User.collection.deleteMany({})]);
  await User.collection.insertMany([
    { _id: ryan, name: 'Ryan', email: 'ryan@example.com' },
    { _id: sam, name: 'Sam', email: 'sam@example.com' },
  ]);
});

describe('organization AI spend', () => {
  it('exposes the recorded provider and credential label without returning secrets or inventing a bill', async () => {
    const profile = await AiModelProfile.collection.insertOne({ label: 'Shared router', secretCiphertext: 'must-not-leak' });
    const row = await run({ projectId: new Types.ObjectId(), user: ryan, model: 'openai/gpt-test', costMicros: 1234, createdAt: '2026-12-03T00:00:00Z' });
    const modelCalls = [{ requestedModel: 'openai/gpt-test', reportedModel: 'openai/gpt-test-version', endpointHost: 'openrouter.ai', startedAt: '2026-12-03T00:00:00Z', httpStatus: 200, responseId: 'gen_test', state: 'validated' }];
    await AiRun.updateOne({ _id: row.insertedId }, { $set: { provider: 'openrouter', modelProfileId: profile.insertedId, modelCalls } });
    await run({ projectId: new Types.ObjectId(), user: ryan, model: 'claude-test', createdAt: '2026-12-03T00:01:00Z', status: 'blocked' });
    const report = await getOrgAiSpend(org, '2026-12');
    expect(report.recentCalls[0]).toMatchObject({ model: 'claude-test', provider: 'Unavailable', credential: 'Unavailable', costMicros: null, status: 'blocked' });
    expect(report.recentCalls[1]).toMatchObject({ model: 'openai/gpt-test', provider: 'openrouter', credential: 'Shared router', costMicros: 1234 });
    expect(report.recentCalls[1].modelCalls).toEqual(modelCalls);
    expect(report.recentCalls[0].modelCalls).toBeUndefined();
    expect(JSON.stringify(report.recentCalls)).not.toContain('must-not-leak');
    await AiModelProfile.collection.deleteOne({ _id: profile.insertedId });
  });
  it('counts whole events and includes failed work in cost per success without counting model calls twice', async () => {
    const organizationId = new Types.ObjectId(org), companyId = new Types.ObjectId();
    const createdAt = new Date('2026-12-02T10:00:00Z');
    const jobId = new Types.ObjectId();
    await Job.collection.insertOne({ _id: jobId, organizationId, design: { skill: 'link_building' } });
    await JobRun.collection.insertMany([
      ...[['completed', 100], ['failed', 300], ['needs_review', 200], ['rejected', 400], ['running', 900]].map(([status, costMicros]) => ({ organizationId, jobId, createdAt, status, costMicros })),
      { organizationId, jobId: new Types.ObjectId(), createdAt, status: 'completed', researchSkill: 'marketing_plan', costMicros: 100 },
      { organizationId, jobId: new Types.ObjectId(), createdAt, status: 'failed', researchSkill: 'marketing_plan', costMicros: 100 },
      { organizationId: new Types.ObjectId(), jobId, createdAt, status: 'completed', costMicros: 9000 },
      { organizationId, jobId, createdAt: new Date('2026-11-30T23:59:59Z'), status: 'completed', costMicros: 9000 },
    ]);
    await BuildRequest.collection.insertMany([
      { organizationId, createdAt, status: 'failed', approvedAt: createdAt, planCostMicros: 100, result: { costMicros: 9999 } },
      { organizationId, createdAt, status: 'discarded', planCostMicros: 300 },
      { organizationId, createdAt, status: 'planning', planCostMicros: 999 },
    ]);
    await CompanyAssistantTurn.collection.insertMany([
      { organizationId, createdAt, role: 'user', costMicros: 9999 },
      { organizationId, createdAt, role: 'assistant', costMicros: 100 },
      { organizationId, createdAt, role: 'status', costMicros: 300 },
      ...[100, 100].map(costMicros => ({ organizationId, userId: ryan, meetingCompanyId: companyId, meetingSessionId: 'meeting', createdAt, role: 'assistant', costMicros })),
      { organizationId, userId: sam, meetingCompanyId: companyId, meetingSessionId: 'meeting', createdAt, role: 'assistant', costMicros: 50 },
    ]);
    await CompanyPlan.collection.insertOne({ organizationId, companyId, userId: ryan, sessionId: 'meeting', createdAt });
    await run({ projectId: new Types.ObjectId(), user: ryan, createdAt: createdAt.toISOString(), costMicros: 999999 });
    const report = await getOrgAiSpend(org, '2026-12');
    expect(report.eventCosts.find(r => r.kind === 'question')).toMatchObject({ events: 2, successful: null, costMicros: 400, averageCostMicros: 200, costPerSuccessMicros: null });
    expect(report.eventCosts.find(r => r.kind === 'job')).toMatchObject({ events: 4, successful: 1, costMicros: 1000, averageCostMicros: 250, costPerSuccessMicros: 1000 });
    expect(report.eventCosts.find(r => r.kind === 'plan')).toMatchObject({ events: 6, successful: 3, costMicros: 850, averageCostMicros: 850 / 6, costPerSuccessMicros: 850 / 3 });
  });

  it('keeps missing costs and zero successes distinct from known free work', async () => {
    const organizationId = new Types.ObjectId(org), createdAt = new Date('2026-12-02T00:00:00Z');
    await CompanyAssistantTurn.collection.insertMany([{ organizationId, createdAt, role: 'assistant' }, { organizationId, createdAt, role: 'status', costMicros: 100 }]);
    await JobRun.collection.insertOne({ organizationId, createdAt, status: 'completed', costMicros: 100, costUnknown: true });
    await BuildRequest.collection.insertOne({ organizationId, createdAt, status: 'discarded', planCostMicros: 0 });
    const report = await getOrgAiSpend(org, '2026-12');
    expect(report.eventCosts.find(r => r.kind === 'question')).toMatchObject({ events: 2, unknownCostEvents: 1, averageCostMicros: null });
    expect(report.eventCosts.find(r => r.kind === 'job')).toMatchObject({ successful: 1, unknownCostEvents: 1, costPerSuccessMicros: null });
    expect(report.eventCosts.find(r => r.kind === 'plan')).toMatchObject({ events: 1, successful: 0, averageCostMicros: 0, costPerSuccessMicros: null });
    expect((await getOrgAiSpend(org, '2026-11')).eventCosts.every(r => r.events === 0 && r.averageCostMicros === null && r.costPerSuccessMicros === null)).toBe(true);
  });

  it('groups by the billed provider, not the model maker, and reconciles to the total', async () => {
    const projectId = new Types.ObjectId();
    await run({ projectId, user: ryan, model: 'claude-sonnet', costMicros: 1000, createdAt: '2026-12-02T23:59:59Z' });
    await AiRun.updateMany({ organizationId: org }, { $set: { provider: 'openrouter' } });
    await run({ projectId, user: ryan, model: 'claude-sonnet', costMicros: 2000, createdAt: '2026-12-03T00:00:00Z' });
    await AiRun.updateMany({ organizationId: org, costMicros: 2000 }, { $set: { provider: 'anthropic' } });
    await run({ projectId, user: ryan, costMicros: 3000, createdAt: '2026-12-03T00:00:01Z' });
    const report = await getOrgAiSpend(org, '2026-12');
    expect(report.byProvider.map(p => [p.key, p.costMicros])).toEqual([['unattributed',3000],['anthropic',2000],['openrouter',1000]]);
    expect(report.byProvider.reduce((sum,p) => sum + p.costMicros,0)).toBe(report.totals.costMicros);
    expect(report.byDay.map(p => [p.date,p.costMicros])).toEqual([['2026-12-02',1000],['2026-12-03',5000]]);
  });
  it('totals the month, labels sources, splits by model and person, and excludes other months and orgs', async () => {
    const client = await Client.create({ organizationId: new Types.ObjectId(), name: 'Tailnote', color: '#111' });
    const project = await Project.create({ name: 'Tailnote', projectType: 'internal', category: 'website', status: 'launched', color: '#111', userId: ryan, clientId: client._id });
    const assistant = assistantLedgerProjectId(org);
    const freeChat = freeChatLedgerProjectId(org);

    await run({ projectId: assistant, user: ryan, costMicros: 2_000_000, model: 'claude-sonnet', createdAt: '2026-09-03T10:00:00Z' });
    await run({ projectId: assistant, user: ryan, costMicros: 1_000_000, model: 'claude-sonnet', createdAt: '2026-09-03T12:00:00Z' });
    await run({ projectId: freeChat, user: sam, costMicros: 500_000, model: 'gpt-5', createdAt: '2026-09-10T09:00:00Z' });
    await run({ projectId: project._id as Types.ObjectId, user: sam, costMicros: 250_000, model: 'gpt-5', createdAt: '2026-09-11T09:00:00Z' });
    await run({ projectId: project._id as Types.ObjectId, user: sam, model: 'gpt-5', createdAt: '2026-09-12T09:00:00Z' });
    await run({ projectId: assistant, user: ryan, costMicros: 9_000_000, createdAt: '2026-08-31T23:59:00Z' });
    await run({ projectId: assistant, user: ryan, costMicros: 9_000_000, createdAt: '2026-09-05T00:00:00Z', organizationId: 'someone-else' });

    await AiBudget.create({ organizationId: org, scopeKey: 'organization', period: '2026-09', limitMicros: 50_000_000, spentMicros: 3_750_000, reservedMicros: 200_000 });
    await AiSearchApiUsage.create({ organizationId: org, periodMonth: '2026-09', braveQueries: 10, googleCseWebQueries: 5, googleCseImageQueries: 0 });

    const spend = await getOrgAiSpend(org, '2026-09', new Date('2026-09-28T12:00:00Z'));
    expect(spend.totals).toEqual({ costMicros: 3_750_000, runs: 5, unknownCostRuns: 1, inputTokens: 500, outputTokens: 250 });
    expect(spend.budget).toEqual({ limitMicros: 50_000_000, spentMicros: 3_750_000, reservedMicros: 200_000 });
    expect(spend.byDay).toEqual([
      { date: '2026-09-03', costMicros: 3_000_000, runs: 2, unknownCostRuns: 0 },
      { date: '2026-09-10', costMicros: 500_000, runs: 1, unknownCostRuns: 0 },
      { date: '2026-09-11', costMicros: 250_000, runs: 1, unknownCostRuns: 0 },
      { date: '2026-09-12', costMicros: 0, runs: 1, unknownCostRuns: 1 },
    ]);
    expect(spend.bySource.map((s) => [s.label, s.costMicros, s.runs])).toEqual([
      ['Nucleas', 3_000_000, 2],
      ['Free Chat', 500_000, 1],
      ['Tailnote', 250_000, 2],
    ]);
    expect(spend.byUser.reduce((sum, row) => sum + row.inputTokens, 0)).toBe(500);
    expect(spend.byModel.reduce((sum, row) => sum + row.outputTokens, 0)).toBe(250);
    expect(spend.bySource.every((row) => row.unknownTokenRuns === 0)).toBe(true);
    await AiRun.collection.insertOne({ organizationId: org, projectId: 'unreported', model: 'free/no-usage', status: 'completed', createdAt: new Date('2026-09-20T12:00:00Z') } as never);
    const unreported = (await getOrgAiSpend(org, '2026-09')).byModel.find((row) => row.key === 'free/no-usage');
    expect(unreported).toMatchObject({ runs: 1, inputTokens: 0, outputTokens: 0, unknownTokenRuns: 1 });
    await AiRun.collection.deleteOne({ model: 'free/no-usage' });
    expect(spend.byModel.map((m) => [m.label, m.costMicros])).toEqual([
      ['claude-sonnet', 3_000_000],
      ['gpt-5', 750_000],
    ]);
    expect(spend.byUser.map((u) => [u.label, u.costMicros])).toEqual([
      ['Ryan', 3_000_000],
      ['Sam', 750_000],
    ]);
    expect(spend.search.braveQueries + spend.search.googleQueries).toBe(15);
  });

  it('breaks spending down by job from the costs job runs and Ask answers already record, and shows cache use by model', async () => {
    const orgId = new Types.ObjectId(org);
    const linkJob = await Job.collection.insertOne({ organizationId: orgId, design: { name: 'Find review sites', skill: 'link_building' }, request: 'x' });
    const postJob = await Job.collection.insertOne({ organizationId: orgId, design: { name: 'New game posts', skill: 'social_publish' }, request: 'y' });
    const jobRun = (jobId: Types.ObjectId, costMicros: number, createdAt: string) => JobRun.collection.insertOne({ organizationId: orgId, jobId, costMicros, createdAt: new Date(createdAt) });
    await jobRun(linkJob.insertedId, 3_000_000, '2026-09-03T10:00:00Z');
    await jobRun(linkJob.insertedId, 1_000_000, '2026-09-04T10:00:00Z');
    await jobRun(postJob.insertedId, 500_000, '2026-09-04T10:00:00Z');
    await jobRun(postJob.insertedId, 9_000_000, '2026-08-04T10:00:00Z');
    await CompanyAssistantTurn.collection.insertOne({ organizationId: orgId, role: 'assistant', costMicros: 2_000_000, createdAt: new Date('2026-09-05T10:00:00Z') });
    await run({ projectId: assistantLedgerProjectId(org), user: ryan, costMicros: 1, model: 'anthropic/claude-sonnet-5.5', cacheReadTokens: 40, createdAt: '2026-09-03T10:00:00Z' });

    const spend = await getOrgAiSpend(org, '2026-09', new Date('2026-09-28T12:00:00Z'));
    expect(spend.byJob.map((row) => [row.label, row.detail, row.costMicros, row.runs])).toEqual([
      ['Find review sites', 'link building', 4_000_000, 2],
      ['Ask', 'answers in Ask Nucleas', 2_000_000, 1],
      ['New game posts', 'social publish', 500_000, 1],
    ]);
    expect(spend.byModel.find((row) => row.key === 'anthropic/claude-sonnet-5.5')?.detail).toBe('40% of input read from cache');
  });

  it('returns an empty month cleanly and validates periods', async () => {
    const spend = await getOrgAiSpend(org, '2026-07');
    expect(spend.totals.runs).toBe(0);
    expect(spend.budget.limitMicros).toBeNull();
    expect(isValidPeriod('2026-09')).toBe(true);
    expect(isValidPeriod('2026-13')).toBe(false);
    expect(isValidPeriod('26-9')).toBe(false);
  });
});

describe('pending hold reconciliation', () => {
  it('lists organization holds once and settles both scopes with an audit event', async () => {
    const projectId = new Types.ObjectId();
    const inserted = await run({ projectId, user: ryan, createdAt: '2026-10-18T12:00:00Z', status: 'blocked' });
    const budgetIds = [];
    for (const scopeKey of ['organization', `project:${projectId}`]) {
      const budget = await AiBudget.create({ organizationId: org, scopeKey, period: '2026-10', limitMicros: 25000000, spentMicros: 0, reservedMicros: 1000000 });
      budgetIds.push(budget._id);
      await AiBudgetReservation.create({ organizationId: org, runId: inserted.insertedId, budgetId: budget._id, amountMicros: 1000000 });
    }
    expect(await pendingHolds(org, '2026-10')).toHaveLength(1);
    expect(await pendingHolds('different-org', '2026-10')).toHaveLength(0);
    await expect(reconcileHold('different-org', String(inserted.insertedId), String(ryan), 40000, 'Verified provider usage record')).rejects.toThrow();
    await reconcileHold(org, String(inserted.insertedId), String(ryan), 40000, 'Verified provider usage record');
    for (const budget of await AiBudget.find({ _id: { $in: budgetIds } }).lean()) expect(budget).toMatchObject({ reservedMicros: 0, spentMicros: 40000 });
    expect(await pendingHolds(org, '2026-10')).toHaveLength(0);
    expect(await AiRun.findById(inserted.insertedId).lean()).toMatchObject({ costMicros: 40000 });
    expect(await AiRunEvent.findOne({ runId: inserted.insertedId, type: 'budget.reconciled' }).lean()).toMatchObject({ summary: expect.stringContaining('Verified provider usage record') });
    await expect(reconcileHold(org, String(inserted.insertedId), String(ryan), 0, 'Try to release the same hold twice')).rejects.toThrow('already been reconciled');
  });
  it('does not permit releasing active calls', async () => {
    const inserted = await run({ projectId: new Types.ObjectId(), user: ryan, createdAt: '2026-10-18T12:00:00Z', status: 'running' });
    await expect(reconcileHold(org, String(inserted.insertedId), String(ryan), 0, 'Confirmed no billable usage')).rejects.toThrow('Only finished runs');
  });
});
