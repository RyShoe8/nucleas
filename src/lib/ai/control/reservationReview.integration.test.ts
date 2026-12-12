import { beforeAll, afterAll, beforeEach, expect, it } from 'vitest';
import mongoose, { Types } from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server-core';
import { AiBudget, AiBudgetReservation, AiRun, AiRunEvent } from '@/lib/models/AiControl';
import { listReservations, reconcileRecordedHolds, previewStaleHolds, reconcileReservation, releaseStaleHolds, staleHoldBlocker } from './reservationReview';

let repl: MongoMemoryReplSet;
beforeAll(async () => {
  repl = await MongoMemoryReplSet.create({ replSet: { count: 1, ip: '127.0.0.1', storageEngine: 'wiredTiger' } });
  await mongoose.connect(repl.getUri('reservation_review'));
  await Promise.all([AiBudget.init(), AiBudgetReservation.init(), AiRun.init(), AiRunEvent.init()]);
}, 120_000);
afterAll(async () => { await mongoose.disconnect(); await repl?.stop(); });
beforeEach(async () => { await Promise.all([AiBudget.deleteMany({}), AiBudgetReservation.deleteMany({}), AiRun.deleteMany({}), AiRunEvent.deleteMany({})]); });
const projectId = new Types.ObjectId();
async function fixture(status = 'failed', costMicros?: number) {
  const run = await AiRun.create({ organizationId: 'org', projectId, createdByUserId: new Types.ObjectId(), role: 'worker', status, costMicros, inputDigest: 'input', policyDigest: 'policy' });
  for (const scopeKey of ['organization', `project:${projectId}`]) {
    const budget = await AiBudget.findOneAndUpdate({ organizationId: 'org', scopeKey, period: new Date().toISOString().slice(0, 7) },
      { $setOnInsert: { limitMicros: 75e6 }, $inc: { reservedMicros: 2e6 } }, { upsert: true, new: true });
    await AiBudgetReservation.create({ organizationId: 'org', runId: run._id, budgetId: budget._id, amountMicros: 2e6 });
  }
  return String(run._id);
}
it('settles both scopes once, audits once, and lists the organization hold only once', async () => {
  const id = await fixture('completed', 1234);
  expect((await listReservations('org')).rows).toHaveLength(1);
  await Promise.all([reconcileReservation('org', 'admin', id), reconcileReservation('org', 'admin', id)]);
  expect(await AiRunEvent.countDocuments({})).toBe(1);
  for (const budget of await AiBudget.find().lean()) expect(budget).toMatchObject({ reservedMicros: 0, spentMicros: 1234 });
  expect((await listReservations('org')).total).toBe(0);
});
it('retains unknown usage until an administrator supplies verified cost evidence', async () => {
  const id = await fixture();
  await expect(reconcileReservation('org', 'admin', id)).rejects.toThrow('Cost is unknown');
  expect(await AiBudgetReservation.countDocuments({ state: 'reserved' })).toBe(2);
  await reconcileReservation('org', 'admin', id, { actualMicros: 4321, evidence: 'Provider usage record request-123 confirms this cost.' });
  expect((await AiRun.findById(id))?.costMicros).toBe(4321);
  expect((await AiRunEvent.findOne())?.summary).toContain('request-123');
});
it('does not expose or settle another organization’s reservations', async () => {
  const id = await fixture('completed', 10);
  expect((await listReservations('other')).total).toBe(0);
  await expect(reconcileReservation('other', 'admin', id)).rejects.toThrow('Run unavailable');
});
it('lets a blocked run, which never executes again, be reconciled with a verified cost', async () => {
  const id = await fixture('blocked');
  expect((await listReservations('org')).rows[0].terminal).toBe(true);
  await reconcileReservation('org', 'admin', id, { actualMicros: 1200, evidence: 'Provider usage record request-456 confirms this cost.' });
  expect((await AiRun.findById(id))?.costMicros).toBe(1200);
});
it.each(['queued', 'running', 'review_required'])('protects %s runs even with a supplied cost', async status => {
  const id = await fixture(status, 10);
  await expect(reconcileReservation('org', 'admin', id, { actualMicros: 0, evidence: 'Administrator checked usage.' })).rejects.toThrow('can still execute');
});
it('rolls back all changes if either scope has an inconsistent ledger', async () => {
  const id = await fixture('completed', 100);
  await AiBudget.updateOne({ scopeKey: { $ne: 'organization' } }, { $set: { reservedMicros: 0 } });
  await expect(reconcileReservation('org', 'admin', id)).rejects.toThrow('inconsistent');
  expect(await AiBudgetReservation.countDocuments({ state: 'reserved' })).toBe(2);
  expect((await AiBudget.findOne({ scopeKey: 'organization' }))?.spentMicros).toBe(0);
  expect(await AiRunEvent.countDocuments({})).toBe(0);
});

const later = () => new Date(Date.now() + 48 * 3_600_000);
it('releases stale finished holds without receipts, records no spend, and audits each release', async () => {
  const id = await fixture('blocked');
  const preview = await previewStaleHolds('org', 24, later());
  expect(preview).toMatchObject({ count: 1, totalMicros: 2e6, runIds: [id] });
  await Promise.all([releaseStaleHolds('org', 'admin', 24, [id], later()), releaseStaleHolds('org', 'admin', 24, [id], later())]);
  for (const budget of await AiBudget.find().lean()) expect(budget).toMatchObject({ reservedMicros: 0, spentMicros: 0 });
  expect(await AiBudgetReservation.countDocuments({ state: 'released' })).toBe(2);
  expect((await AiRun.findById(id))?.costMicros).toBeUndefined();
  const events = await AiRunEvent.find().lean();
  expect(events).toHaveLength(1);
  expect(events[0]).toMatchObject({ type: 'budget.released' });
  expect(events[0].summary).toContain('without a confirmed cost');
  expect((await listReservations('org')).total).toBe(0);
});
it('keeps recent, receipted, costed, and still-executing holds', async () => {
  const recent = await fixture('failed');
  const receipted = await fixture('blocked');
  await AiRun.updateOne({ _id: receipted }, { $set: { modelCalls: [{ endpointHost: 'api.example.com', state: 'attempted' }] } });
  const costed = await fixture('completed', 50);
  const active = await Promise.all(['queued', 'running', 'review_required', 'waiting_for_approval'].map(s => fixture(s)));
  const preview = await previewStaleHolds('org', 24, later());
  expect(preview.count).toBe(1);
  expect(preview.skipped).toMatchObject({ active: 4, receipts: 1, recorded_cost: 1 });
  expect((await previewStaleHolds('org', 24)).skipped).toMatchObject({ active: 4, recent: 3 });
  const result = await releaseStaleHolds('org', 'admin', 24, [receipted, costed, ...active], later());
  expect(result).toEqual({ released: 0, releasedMicros: 0, skipped: 6 });
  expect((await releaseStaleHolds('org', 'admin', 24, [recent])).released).toBe(0);
  expect(await AiBudgetReservation.countDocuments({ state: 'reserved' })).toBe(14);
  expect(await AiRunEvent.countDocuments({})).toBe(0);
});
it('does not release another organization’s holds', async () => {
  const id = await fixture('blocked');
  expect((await previewStaleHolds('other', 24, later())).count).toBe(0);
  await expect(releaseStaleHolds('other', 'admin', 24, [id], later())).rejects.toThrow('No budget');
  expect(await AiBudgetReservation.countDocuments({ state: 'reserved' })).toBe(2);
});
it('still records a cost verified after the hold was released', async () => {
  const id = await fixture('failed');
  await releaseStaleHolds('org', 'admin', 24, [id], later());
  await reconcileReservation('org', 'admin', id, { actualMicros: 777, evidence: 'Provider usage record request-9 confirms this cost.' });
  for (const budget of await AiBudget.find().lean()) expect(budget).toMatchObject({ reservedMicros: 0, spentMicros: 777 });
  expect(staleHoldBlocker({ status: 'blocked' }, new Date(), new Date(Date.now() - 1))).toBe('recent');
});

it('automatically settles recorded terminal costs once and leaves all uncertain or active holds intact', async () => {
  await fixture('completed', 123);
  await fixture('blocked');
  await fixture('running', 456);
  expect(await reconcileRecordedHolds()).toBe(1);
  expect(await reconcileRecordedHolds()).toBe(0);
  expect((await listReservations('org')).total).toBe(2);
  expect((await AiBudget.findOne({scopeKey:'organization'}))?.spentMicros).toBe(123);
});

it('expires unknown terminal holds once, preserves receipts, and later books a verified charge exactly once', async () => {
  const { expireUnknownHolds } = await import('./reservationReview');
  const id = await fixture('blocked');
  await AiRun.updateOne({ _id: id }, { $set: { modelCalls: [{ httpStatus: 200, state: 'response_received' }] } });
  expect(await expireUnknownHolds()).toBe(0);
  const counts = await Promise.all([expireUnknownHolds(later()), expireUnknownHolds(later())]);
  expect(counts.reduce((a,b) => a+b)).toBe(1);
  const run = await AiRun.findById(id);
  expect(run?.modelCalls?.[0].httpStatus).toBe(200);
  expect(run?.costMicros).toBeUndefined();
  await AiRun.updateOne({ _id: id }, { $set: { costMicros: 2200 } });
  expect(await reconcileRecordedHolds()).toBe(1);
  expect(await reconcileRecordedHolds()).toBe(0);
  for (const budget of await AiBudget.find()) expect(budget).toMatchObject({ reservedMicros: 0, spentMicros: 2200 });
});

it('expires only interrupted credential calls with an expired heartbeat', async () => {
  const { expireUnknownHolds } = await import('./reservationReview');
  const expired = await fixture('running'), live = await fixture('running'), legacy = await fixture('running');
  const now = later(), profile = new Types.ObjectId();
  for (const [id, heartbeat] of [[expired, new Date()], [live, now]] as const) {
    await AiRun.updateOne({ _id: id }, { $set: { modelProfileId: profile, reservationHeartbeatAt: heartbeat } });
  }
  expect(await expireUnknownHolds(now)).toBe(1);
  expect((await AiRun.findById(expired))?.failureCode).toBe('interrupted');
  for (const id of [live, legacy]) expect((await AiRun.findById(id))?.status).toBe('running');
});
