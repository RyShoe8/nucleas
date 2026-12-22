import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import mongoose, { Types } from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server-core';
import { AiDispatchLock, AiDispatchUsage } from '@/lib/models/AiControl';
import { AiSettings, AiSettingsAudit } from '@/lib/models/AiSettings';
import { AiModelProfile } from '@/lib/models/AiModelProfile';
import User from '@/lib/models/User';
import { defaultPlatformAiSettings } from '@/lib/ai/settingsSchema';
import { platformSettingsId, saveSettings, readPlatformSettings } from '@/lib/ai/control/settings';
import { saveBudgetSettings } from '@/lib/ai/control/budgetSettings';
import { getPipelineInferencePolicy } from '@/lib/ai/control/config';
import { DISPATCH_USAGE_ID, reserveDispatch } from '@/lib/ai/control/dispatchLimits';
import { aiTransaction } from '@/lib/ai/control/transaction';
import { AiExecutionProbe, runExecutionProbe } from '@/lib/ai/control/executionProbe';

// Never read .env.local, use production MongoDB, or invoke a real model in this suite.
vi.mock('@/lib/db/mongodb', () => ({ default: async () => mongoose }));
vi.mock('@/lib/auth/middleware', () => ({ requireAuth: vi.fn() }));

const DB = 'nucleas_ai_test_control';
let replica: MongoMemoryReplSet;
let access: { userId: string; organizationId: string; projectId: string };
const models = [AiExecutionProbe, AiModelProfile, AiDispatchUsage, AiDispatchLock, AiSettings, AiSettingsAudit, User];

beforeAll(async () => {
  replica = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: 'wiredTiger', ip: '127.0.0.1' },
    instanceOpts: [{ args: ['--wiredTigerCacheSizeGB', '0.25'] }] });
  await mongoose.connect(replica.getUri(DB));
  await Promise.all(models.map(item => item.createIndexes()));
}, 180000);
afterAll(async () => { await mongoose.disconnect(); await replica?.stop(); }, 30000);
beforeEach(async () => {
  if (mongoose.connection.host !== '127.0.0.1' || mongoose.connection.name !== DB) throw new Error('Refusing to clear a non-test database.');
  for (const item of models) await item.collection.deleteMany({});
  vi.stubEnv('NUCLEAS_AI_REMOTE_BEARER_TOKEN', 'synthetic-only');
  await AiSettings.create({ _id: platformSettingsId, value: { ...defaultPlatformAiSettings,
    remoteEnabled: true, dispatchEnabled: true, model: 'synthetic-model',
    reservationMicros: 25, organizationLimitMicros: 100, projectLimitMicros: 75,
  } });
  const user = await User.create({ email: 'ai-test@example.invalid', password: 'synthetic', organizationId: 'org-test' });
  access = { userId: String(user._id), organizationId: 'org-test', projectId: String(new Types.ObjectId()) };
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe('AI settings, limits and diagnostics on a real isolated replica set', () => {
  it.each([undefined, 'chat', 'responses'] as const)('sends diagnostic %s once under concurrency and retains its dispatch lock', async kind => {
    await User.updateOne({ _id: access.userId }, { $set: { isAdmin: true } });
    await AiSettings.updateOne({ _id: platformSettingsId }, { $set: { 'value.model': defaultPlatformAiSettings.model } });
    const fetchMock = vi.fn().mockImplementation(async () => new Response(JSON.stringify({ output: [] })));
    vi.stubGlobal('fetch', fetchMock);
    const attempts = await Promise.allSettled([runExecutionProbe(access.userId, kind), runExecutionProbe(access.userId, kind)]);
    expect(attempts.filter(item => item.status === 'fulfilled')).toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(await AiExecutionProbe.countDocuments()).toBe(1);
    expect((await AiDispatchUsage.findById(DISPATCH_USAGE_ID))?.attempts).toBe(1);
    expect((await AiDispatchLock.findById(DISPATCH_USAGE_ID))?.expiresAt.getTime()).toBeGreaterThan(Date.now());
    await expect(runExecutionProbe(access.userId, kind)).rejects.toThrow('already been attempted');
    if (kind) {
      expect(await AiExecutionProbe.exists({ _id: 'remote-execution-probe-v1' })).toBeNull();
      await expect(runExecutionProbe(access.userId, kind === 'chat' ? 'responses' : 'chat')).rejects.toThrow('Shared inference is busy');
    }
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
  it('does not consume the diagnostic when shared inference is busy or the actor is unauthorized', async () => {
    const fetchMock = vi.fn(); vi.stubGlobal('fetch', fetchMock);
    await expect(runExecutionProbe(access.userId)).rejects.toMatchObject({ status: 403 });
    await User.updateOne({ _id: access.userId }, { $set: { isAdmin: true } });
    await AiSettings.updateOne({ _id: platformSettingsId }, { $set: { 'value.model': defaultPlatformAiSettings.model } });
    await AiDispatchLock.create({ _id: DISPATCH_USAGE_ID, token: 'synthetic', expiresAt: new Date(Date.now() + 60000) });
    await expect(runExecutionProbe(access.userId)).rejects.toMatchObject({ status: 409 });
    expect(fetchMock).not.toHaveBeenCalled(); expect(await AiExecutionProbe.countDocuments()).toBe(0);
  });
  it('rolls back quota with a failed dispatch transaction', async () => {
    await expect(aiTransaction(async session => {
      expect(await reserveDispatch(defaultPlatformAiSettings, new Date(), session)).toBe(true);
      throw new Error('Synthetic marker failure');
    })).rejects.toThrow('Synthetic marker failure');
    expect(await AiDispatchUsage.countDocuments()).toBe(0);
  });
  it('serializes concurrent reservations and never resets usage on settings edits', async () => {
    const limits = { dailyRequestLimit: 1, minimumIntervalSeconds: 300 };
    // Pre-create the singleton to exercise transaction write-conflict retry.
    await AiDispatchUsage.create({ _id: DISPATCH_USAGE_ID, day: '2000-01-01', attempts: 0, lastStartedAt: new Date(0) });
    const results = await Promise.all([1, 2].map(() => aiTransaction(session => reserveDispatch(limits, new Date(), session))));
    expect(results.filter(Boolean)).toHaveLength(1);
    const settings = await readPlatformSettings();
    await saveSettings(platformSettingsId, settings.revision, { ...settings.value, maxOutputTokens: 1024 }, access.userId);
    expect((await AiDispatchUsage.findById(DISPATCH_USAGE_ID))?.attempts).toBe(1);
  });
  it('persists audited settings and rejects concurrent stale saves', async () => {
    const prior = await readPlatformSettings();
    const results = await Promise.all([
      saveSettings(platformSettingsId, prior.revision, { ...prior.value, model: 'model-a' }, access.userId),
      saveSettings(platformSettingsId, prior.revision, { ...prior.value, model: 'model-b' }, access.userId),
    ]);
    expect(results.filter(Boolean)).toHaveLength(1);
    expect((await readPlatformSettings()).revision).toBe(1);
    expect(await AiSettingsAudit.countDocuments()).toBe(1);
    expect(JSON.stringify(await AiSettingsAudit.find().lean())).not.toContain('synthetic-only');
  });
  it('honors lower scoped limits without changing another organization', async () => {
    await saveBudgetSettings({ userId: access.userId, organizationId: access.organizationId, projectId: undefined }, 0, { limitMicros: 50 });
    expect((await getPipelineInferencePolicy(access.organizationId, access.projectId)).organizationLimitMicros).toBe(50);
    expect((await getPipelineInferencePolicy('another-organization', String(new Types.ObjectId()))).organizationLimitMicros).toBe(100);
    await expect(saveBudgetSettings({ userId: access.userId, organizationId: access.organizationId, projectId: access.projectId }, 0, { limitMicros: 60 })).rejects.toMatchObject({ status: 400 });
  });
});
