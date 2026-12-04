import { afterAll, beforeAll, expect, it } from 'vitest';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server-core';
import { AiDispatchLock } from '@/lib/models/AiControl';
import { holdDispatchLock, releaseDispatchLock, freeModelBusy, renewDispatchLock } from './dispatchLock';

let replica: MongoMemoryReplSet;
beforeAll(async () => { replica = await MongoMemoryReplSet.create({ replSet: { count: 1 } }); await mongoose.connect(replica.getUri('rogly_slots')); }, 120_000);
afterAll(async () => { await mongoose.disconnect(); await replica?.stop(); });
it('admits only three simultaneous callers, and a released slot admits another without overwriting holders', async () => {
  const attempts = await Promise.allSettled(Array.from({ length: 8 }, (_, i) => holdDispatchLock(`token-${i}`, 60_000)));
  expect(attempts.filter(a => a.status === 'fulfilled')).toHaveLength(3);
  expect(await freeModelBusy()).toBe(true);
  const holders = await AiDispatchLock.find().lean();
  expect(holders).toHaveLength(3);
  await releaseDispatchLock(holders[1].token);
  expect(await freeModelBusy()).toBe(false);
  await holdDispatchLock('next', 60_000);
  expect(await freeModelBusy()).toBe(true);
  expect(await renewDispatchLock({ token: holders[1].token, expiresAt: new Date(Date.now() + 120_000) })).toBe(false);
  expect(await AiDispatchLock.countDocuments({ token: { $in: [holders[0].token, holders[2].token] } })).toBe(2);
});
