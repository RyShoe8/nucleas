import { describe, expect, it, vi } from 'vitest';
import { Types } from 'mongoose';

const updates: { filter: unknown; update: Record<string, Record<string, unknown>> }[] = [];
let claims: unknown[] = [];
vi.mock('server-only', () => ({}));
vi.mock('./checkResults', () => ({
  AiModelCheck: {
    findOneAndUpdate: () => ({ lean: async () => claims.shift() ?? null }),
    updateOne: async (filter: unknown, update: Record<string, Record<string, unknown>>) => { updates.push({ filter, update }); return { matchedCount: 1 }; },
  },
  toCheckRow: () => ({}),
}));
vi.mock('./catalog', () => ({ listAvailableModels: async () => [] }));
vi.mock('@/lib/ai/rolePipeline/profiles', () => ({ gatewayFromModelProfile: async () => ({}) }));
vi.mock('@/lib/ai/control/dispatchLock', () => ({ holdDispatchLock: async () => {}, releaseDispatchLock: async () => {}, waitForDispatchLock: async () => {} }));

import { GatewayError } from '@nucleas/ai-core/gateway';
import { runQueuedModelChecks, type CheckCaller } from './modelChecks';

describe('model checks on a rate-limited free model', () => {
  it('waits out the time the provider gave instead of failing, and moves on', async () => {
    claims = [{ _id: new Types.ObjectId(), profileId: new Types.ObjectId(), model: 'tencent/hy3-free', progress: null }];
    const limited = () => { throw new GatewayError('rate_limit', { kind: 'http', httpStatus: 429, providerReason: 'err_free_rate', retryAfterSeconds: 37 }); };
    const caller: CheckCaller = { plain: async () => limited(), tools: async () => limited() };
    const before = Date.now();
    await runQueuedModelChecks({ budgetMs: 5_000, caller: async () => caller });
    const requeue = updates.find((u) => u.update.$set?.status === 'queued');
    expect(requeue).toBeTruthy();
    const retryAt = (requeue!.update.$set.retryAt as Date).getTime();
    expect(retryAt - before).toBeGreaterThanOrEqual(37_000);
    expect(retryAt - before).toBeLessThan(40_000);
    expect(updates.some((u) => u.update.$set?.status === 'failed')).toBe(false);
  });
});
