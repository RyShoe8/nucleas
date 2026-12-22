import { afterAll, beforeAll, expect, it } from 'vitest';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server-core';
import { independentChecks, RESEARCH_CONCURRENCY } from './resourceLimits';
import { AiDispatchLock } from '@/lib/models/AiControl';
import { nextRoglyWaiter, scheduleRogly, holdDispatchLock, releaseDispatchLock, assertDispatchLockClaimable, renewDispatchLock } from './dispatchLock';

let replica: MongoMemoryReplSet;
beforeAll(async () => { replica = await MongoMemoryReplSet.create({ replSet: { count: 1 } }); await mongoose.connect(replica.getUri('rogly_slots')); }, 120_000);
afterAll(async () => { await mongoose.disconnect(); await replica?.stop(); });
it('admits only six simultaneous callers, and a released slot admits another without overwriting holders', async () => {
  const attempts = await Promise.allSettled(Array.from({ length: 8 }, (_, i) => holdDispatchLock(`token-${i}`, 60_000)));
  expect(attempts.filter(a => a.status === 'fulfilled')).toHaveLength(6);
  await expect(assertDispatchLockClaimable(new Date())).rejects.toThrow();
  const holders = await AiDispatchLock.find().lean();
  expect(holders).toHaveLength(6);
  await releaseDispatchLock(holders[1].token);
  await expect(assertDispatchLockClaimable(new Date())).resolves.toBeUndefined();
  await holdDispatchLock('next', 60_000);
  await expect(assertDispatchLockClaimable(new Date())).rejects.toThrow();
  expect(await renewDispatchLock({ token: holders[1].token, expiresAt: new Date(Date.now() + 120_000) })).toBe(false);
  expect(await AiDispatchLock.countDocuments({ token: { $in: [holders[0].token, holders[2].token] } })).toBe(2);
});

it('prioritizes old tickets, interactive calls and then the less occupied company', () => {
  const now = 100_000;
  const tickets = [
    { _id: 'a', company: 'one', interactive: false, queuedAt: new Date(now - 100) },
    { _id: 'b', company: 'two', interactive: false, queuedAt: new Date(now - 50) },
  ];
  expect(nextRoglyWaiter(tickets, [{ company: 'one' }], now)._id).toBe('b');
  tickets[0].interactive = true;
  expect(nextRoglyWaiter(tickets, [{ company: 'one' }], now)._id).toBe('a');
  tickets[1].queuedAt = new Date(now - 31_000);
  expect(nextRoglyWaiter(tickets, [], now)._id).toBe('b');
});

it('cleans up an aborted admission without starting the call', async () => {
  const controller = new AbortController();
  controller.abort();
  let admitted = false;
  await expect(scheduleRogly(async () => { admitted = true; },
    { company: 'aborted', interactive: true, signal: controller.signal })).rejects.toMatchObject({ code: 'cancelled' });
  expect(admitted).toBe(false);
  const { AiDispatchWaiter } = await import('@/lib/models/AiControl');
  expect(await AiDispatchWaiter.countDocuments({ company: 'aborted' })).toBe(0);
});

it('keeps three job slots and caps independent checks at two while preserving assignment order', async () => {
  expect(RESEARCH_CONCURRENCY).toBe(3);
  let active = 0, peak = 0;
  const result = await independentChecks([4, 1, 3, 2], async delay => {
    peak = Math.max(peak, ++active);
    await new Promise(resolve => setTimeout(resolve, delay));
    active--;
    return delay;
  });
  expect(peak).toBe(2);
  expect(result).toEqual([4, 1, 3, 2]);
});
