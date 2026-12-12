import { beforeAll, afterAll, beforeEach, expect, it, vi } from 'vitest';
import mongoose, { Types } from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server-core';
vi.mock('server-only', () => ({}));
import { AiCreditAlert, AiModelHealth, recordModelFailure, recordModelSuccess, failurePolicy, CREDIT_COOLDOWN_MS } from './health';
import { AiModelProfile } from '@/lib/models/AiModelProfile';
import { exhaustedCreditAttention } from '@/lib/ai/billing/accounts';
let db: MongoMemoryServer;
beforeAll(async () => { db = await MongoMemoryServer.create(); await mongoose.connect(db.getUri()); await AiCreditAlert.init(); await AiModelHealth.init(); });
afterAll(async () => { await mongoose.disconnect(); await db.stop(); });
beforeEach(async () => { await AiCreditAlert.deleteMany({}); await AiModelHealth.deleteMany({}); await AiModelProfile.deleteMany({}); });

it('uses an hour for credit exhaustion, not ordinary rate limits or bad keys', () => {
  expect(failurePolicy({ httpStatus: 402 })?.baseCooldownMs).toBe(CREDIT_COOLDOWN_MS);
  expect(failurePolicy({ httpStatus: 429, message: 'insufficient_quota' })?.baseCooldownMs).toBe(CREDIT_COOLDOWN_MS);
  expect(failurePolicy({ httpStatus: 429 })?.baseCooldownMs).toBe(120000);
  expect(failurePolicy({ httpStatus: 401 })?.baseCooldownMs).toBe(1800000);
});

it('keeps one organization-scoped refill notice through cooldown expiry and clears it on success', async () => {
  const profile = await AiModelProfile.create({ key: 'credit-test', label: 'Claude direct', provider: 'anthropic', tier: 'commercial', protocol: 'openai-chat', endpoint: 'https://api.anthropic.com/v1/messages', secretCiphertext: 'unused', secretLast4: 'test', enabled: true });
  const input = { organizationId: 'org', profileId: String(profile._id), model: 'claude', httpStatus: 402 };
  const started = Date.now();
  await recordModelFailure(input);
  await recordModelFailure({ ...input, model: 'other-claude' });
  const health = await AiModelHealth.findOne({ profileId: profile._id }).lean();
  expect(health?.model).toBe('');
  expect(health!.until.getTime()).toBeGreaterThanOrEqual(started + CREDIT_COOLDOWN_MS);
  expect(health!.until.getTime()).toBeLessThan(Date.now() + CREDIT_COOLDOWN_MS + 1000);
  expect(await AiCreditAlert.countDocuments()).toBe(1);
  expect(await exhaustedCreditAttention('other-org')).toEqual([]);
  expect(await exhaustedCreditAttention('org')).toMatchObject([{ title: 'Claude direct: refill API credits', moduleId: 'ai-budgets' }]);
  await AiModelHealth.deleteMany({}); // TTL expiry must not claim the account was refilled.
  expect(await exhaustedCreditAttention('org')).toHaveLength(1);
  await recordModelSuccess(String(profile._id), 'claude');
  expect(await exhaustedCreditAttention('org')).toEqual([]);
});

it('keeps a Google cooldown through overlapping successes and shorter retry hints', async () => {
  const profileId = String(new Types.ObjectId());
  const input = { provider: 'google', profileId, model: 'gemini', httpStatus: 429 };
  const start = Date.now();
  await recordModelFailure({ ...input, retryAfterSeconds: 300 });
  await recordModelSuccess(profileId, 'gemini');
  await recordModelFailure({ ...input, retryAfterSeconds: 10 });
  const row = await AiModelHealth.findOne({ profileId }).lean();
  expect(row?.rateLimitUntil?.getTime()).toBeGreaterThanOrEqual(start + 300000);
  expect(row?.until).toEqual(row?.rateLimitUntil);
  expect(await AiCreditAlert.countDocuments()).toBe(0);
});

it('does not turn authentication failures into refill notices', async () => {
  await recordModelFailure({ organizationId: 'org', profileId: String(new Types.ObjectId()), model: 'model', httpStatus: 401 });
  expect(await AiCreditAlert.countDocuments()).toBe(0);
});
