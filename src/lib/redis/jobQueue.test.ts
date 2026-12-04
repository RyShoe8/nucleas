import { afterEach, beforeEach, expect, it, vi } from 'vitest';
const m = vi.hoisted(() => ({ redis: vi.fn(), get: vi.fn(), run: vi.fn(), job: vi.fn(), add: vi.fn(), previous: vi.fn(), counts: vi.fn() }));
vi.mock('./client', () => ({ redisClient: m.redis, redisPrefix: () => 'nucleas:test' }));
vi.mock('@/lib/models/Job', () => ({ JobRun: { findById: m.run }, Job: { findById: m.job } }));
vi.mock('bullmq', () => ({ Queue: class { on() {} add = m.add; getJob = m.previous; getJobCounts = m.counts; close = async () => {}; } }));
import { enqueueResearchRun, researchDispatchEnabled } from './jobQueue';
const client = { get: m.get };
beforeEach(() => {
  vi.clearAllMocks(); vi.stubEnv('NUCLEAS_REDIS_QUEUE_ENABLED', 'true');
  m.redis.mockResolvedValue(client); m.get.mockResolvedValue('ready'); m.previous.mockResolvedValue(null); m.add.mockResolvedValue({});
  m.counts.mockResolvedValue({ wait: 0, active: 0, delayed: 0 });
  m.run.mockReturnValue({ select: () => ({ lean: async () => ({ jobId: 'job', status: 'running' }) }) });
  m.job.mockReturnValue({ select: () => ({ lean: async () => ({ design: { skill: 'link_building' } }) }) });
});
afterEach(() => vi.unstubAllEnvs());
it('requires explicit opt-in and an available worker before dispatch', async () => {
  vi.stubEnv('NUCLEAS_REDIS_QUEUE_ENABLED', 'false'); expect(await enqueueResearchRun('run')).toBe(false);
  expect(m.redis).not.toHaveBeenCalled();
  vi.stubEnv('NUCLEAS_REDIS_QUEUE_ENABLED', 'true'); m.get.mockResolvedValue(null);
  expect(await enqueueResearchRun('run')).toBe(false); expect(m.add).not.toHaveBeenCalled();
});
it('allows explicit server-side activation while an environment kill switch always wins', async () => {
  vi.stubEnv('NUCLEAS_REDIS_QUEUE_ENABLED', ''); m.get.mockResolvedValue(null);
  expect(await researchDispatchEnabled()).toBe(false);
  m.get.mockResolvedValue('1'); expect(await researchDispatchEnabled()).toBe(true);
  vi.stubEnv('NUCLEAS_REDIS_QUEUE_ENABLED', 'false'); expect(await researchDispatchEnabled()).toBe(false);
});
it('queues only an ID with a stable deduplication ID', async () => {
  expect(await enqueueResearchRun('run')).toBe(true);
  expect(m.add).toHaveBeenCalledWith('run', { runId: 'run' }, { jobId: 'run' });
});
it('falls back after Redis errors and excludes publishing', async () => {
  m.add.mockRejectedValueOnce(Error('offline')); expect(await enqueueResearchRun('run')).toBe(false);
  m.job.mockReturnValue({ select: () => ({ lean: async () => ({ design: { skill: 'social_publish' } }) }) });
  m.add.mockClear(); expect(await enqueueResearchRun('run')).toBe(false); expect(m.add).not.toHaveBeenCalled();
});
it('does not dispatch a completed Mongo run even if Redis lost its history', async () => {
  m.run.mockReturnValue({ select: () => ({ lean: async () => ({ status: 'completed' }) }) });
  expect(await enqueueResearchRun('run')).toBe(false); expect(m.add).not.toHaveBeenCalled();
});
it('keeps backlog bounded and falls back to durable dispatch when full', async () => {
  m.counts.mockResolvedValue({ wait: 990, active: 3, delayed: 7 });
  expect(await enqueueResearchRun('run')).toBe(false); expect(m.add).not.toHaveBeenCalled();
});
it('recovers a still-running Mongo run after a completed queue dispatch without duplicating active entries', async () => {
  const remove = vi.fn(); m.previous.mockResolvedValue({ getState: async () => 'completed', remove });
  expect(await enqueueResearchRun('run')).toBe(true); expect(remove).toHaveBeenCalledOnce(); expect(m.add).toHaveBeenCalledOnce();
  m.add.mockClear();m.previous.mockResolvedValue({ getState: async () => 'active' });
  expect(await enqueueResearchRun('run')).toBe(true);expect(m.add).not.toHaveBeenCalled();
});
