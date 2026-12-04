import { beforeAll, afterAll, beforeEach, expect, it } from 'vitest';
import mongoose, { Types } from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server-core';
import { AiBudget, AiBudgetReservation, AiRun, AiRunEvent } from '@/lib/models/AiControl';
import { listReservations, reconcileReservation } from './reservationReview';

let repl: MongoMemoryReplSet;
beforeAll(async () => {
  repl = await MongoMemoryReplSet.create({ replSet: { count: 1, ip: '127.0.0.1', storageEngine: 'wiredTiger' } });
  await mongoose.connect(repl.getUri('reservation_review'));
  await Promise.all([AiBudget.init(), AiBudgetReservation.init(), AiRun.init(), AiRunEvent.init()]);
}, 120_000);
afterAll(async () => { await mongoose.disconnect(); await repl?.stop(); });
beforeEach(async () => { await Promise.all([AiBudget.deleteMany({}), AiBudgetReservation.deleteMany({}), AiRun.deleteMany({}), AiRunEvent.deleteMany({})]); });
async function fixture(status = 'failed', costMicros?: number) {
  const projectId = new Types.ObjectId();
  const run = await AiRun.create({ organizationId: 'org', projectId, createdByUserId: new Types.ObjectId(), role: 'worker', status, costMicros, inputDigest: 'input', policyDigest: 'policy' });
  for (const scopeKey of ['organization', `project:${projectId}`]) {
    const budget = await AiBudget.create({ organizationId: 'org', scopeKey, period: new Date().toISOString().slice(0, 7), limitMicros: 75e6, reservedMicros: 2e6 });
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
it.each(['queued', 'running', 'blocked', 'review_required'])('protects %s runs even with a supplied cost', async status => {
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
