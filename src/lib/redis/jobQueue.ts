import 'server-only';
import { Queue } from 'bullmq';
import { dueForClaim } from '../jobs/runLifecycle';
import { Job, JobRun } from '@/lib/models/Job';
import { redisClient, redisPrefix } from './client';

let queue: Queue | undefined;
let queueConnection: Awaited<ReturnType<typeof redisClient>>;
export const JOB_QUEUE = 'research-runs';
export const MAX_PENDING_RESEARCH = 1000;
export const workerReadyKey = () => `${redisPrefix()}:worker:research-ready`;
export const researchEnabledKey = () => `${redisPrefix()}:worker:research-enabled`;
export async function researchDispatchEnabled(): Promise<boolean> {
  if (process.env.NUCLEAS_REDIS_QUEUE_ENABLED === 'false') return false;
  if (process.env.NUCLEAS_REDIS_QUEUE_ENABLED === 'true') return true;
  const redis = await redisClient();
  return redis ? (await redis.get(researchEnabledKey()).catch(() => null)) === '1' : false;
}
export async function enqueueResearchRun(runId: string): Promise<boolean> {
  if (!await researchDispatchEnabled()) return false;
  const redis = await redisClient();
  if (!redis) return false;
  try {
    // Do not strand work simply because the Vercel integration was connected before the worker.
    if (!await redis.get(workerReadyKey())) return false;
    const run = await JobRun.findById(runId).select('jobId status queuedAt').lean();
    if (!run || run.status !== 'running' || (run.queuedAt && run.queuedAt>new Date())) return false;
    const job = await Job.findById(run.jobId).select('design.skill').lean();
    if (!job?.design || ['social_publish', 'property_overview'].includes(job.design.skill)) return false;
    if (queue && queueConnection !== redis) { await queue.close().catch(() => undefined); queue = undefined; }
    if (!queue) {
      queueConnection = redis;
      queue = new Queue(JOB_QUEUE, { connection: redis, prefix: redisPrefix(), streams: { events: { maxLen: 1000 } },
        defaultJobOptions: { attempts: 3, backoff: { type: 'exponential', delay: 30_000 }, removeOnComplete: { count: 100, age: 3600 }, removeOnFail: { count: 200, age: 86400 } } });
      queue.on('error', () => {});
    }
    const previous = await queue.getJob(runId);
    if (previous) {
      const state = await previous.getState();
      if (state === 'failed') { await previous.retry(); return true; }
      if (state !== 'completed') return true;
      // Mongo still says running: an earlier dispatch must not prevent durable recovery.
      await previous.remove();
    }
    const pending = await queue.getJobCounts('wait', 'active', 'delayed', 'prioritized', 'waiting-children');
    if (Object.values(pending).reduce((sum, count) => sum + count, 0) >= MAX_PENDING_RESEARCH) return false;
    await queue.add('run', { runId }, { jobId: runId });
    return true;
  } catch { return false; } // Mongo claims and receipts still protect the legacy dispatcher.
}

/** Mongo is the durable dispatch record. Redis losses are recovered by the existing cron. */
export async function reconcileResearchQueue(): Promise<void> {
  if (!await researchDispatchEnabled()) return;
  const pending = await JobRun.find({ status: 'running', ...dueForClaim(new Date()), executionStartedAt: { $exists: false } }).sort({ createdAt: 1 }).limit(20).select('_id').lean();
  for (const run of pending) await enqueueResearchRun(String(run._id));
}
