import { RESEARCH_CONCURRENCY } from '../../src/lib/ai/control/resourceLimits';
import { Queue, Worker } from 'bullmq';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import Redis from 'ioredis';
import connectDB from '../../src/lib/db/mongodb';
import { JobRun } from '../../src/lib/models/Job';
import { JOB_QUEUE, workerReadyKey } from '../../src/lib/redis/jobQueue';
import { redisPrefix } from '../../src/lib/redis/client';
import { missingWorkerConfiguration } from './config';
import { queueEvictionPolicy } from '../../src/lib/redis/queuePolicy';
import { AssistantRequest, assistantReadyKey, processAssistantRequest } from '../../src/lib/ai/company/assistantQueue';

async function start() {
  const missing = missingWorkerConfiguration(process.env);
  if (missing.length) { console.error('[research-worker] Missing configuration:', missing.join(', ')); throw Error('Incomplete worker configuration'); }
  const { executeJobRun } = await import('../../src/lib/jobs/runner');
  const url = process.env.NUCLEAS_REDIS_URL;
  if (!url) throw Error('NUCLEAS_REDIS_URL is required.');
  await connectDB();
  await AssistantRequest.init();
  const connection = new Redis(url, { maxRetriesPerRequest: null });
  connection.on('error', () => console.error('[research-worker] Redis connection unavailable'));
  if (await queueEvictionPolicy(connection) !== 'noeviction') { connection.disconnect(); throw Error('Research queues require maxmemory-policy=noeviction.'); }
  const queue = new Queue(JOB_QUEUE, { connection, prefix: redisPrefix() });
  // Enforced by Redis across overlapping deployments, not merely per Node process.
  await queue.setGlobalConcurrency(RESEARCH_CONCURRENCY);
  const worker = new Worker(JOB_QUEUE, async job => {
    if (!/^[a-f\d]{24}$/i.test(job.data.runId ?? '')) throw Error('Invalid run identifier.');
    await executeJobRun(job.data.runId, { queueWorker: true });
    const run = await JobRun.findById(job.data.runId).select('status queuedAt deferredReview.nextAt executionStartedAt').lean();
    // A future eligibility checkpoint is a successful pause. Mongo reconciliation
    // dispatches it when due, without burning BullMQ retries or an active slot.
    if(run?.status==='running' && run.deferredReview?.nextAt && run.queuedAt && !run.executionStartedAt && run.queuedAt>new Date())return;
    // A live Mongo lease or budget claim may belong to a surviving legacy worker.
    // Never report queue success while that work remains unfinished.
    if (run?.status === 'running') throw Error('Run remains active or waiting; retry through its existing lease.');
  }, { connection, prefix: redisPrefix(), concurrency: RESEARCH_CONCURRENCY, maxStalledCount: 1 });
  worker.on('error', () => console.error('[research-worker] Worker error; inspect saved run state'));
  worker.on('failed', job => console.warn('[research-worker] Dispatch attempt failed', job?.id));
  await worker.waitUntilReady();
  // One consumer for the pilot; Mongo's existing resource guard remains authoritative across deployments.
  const token = randomUUID();
  let lastHeartbeat = 0, stopping = false;
  let assistantWork: Promise<void> | undefined;
  const assistantTimer = setInterval(() => {
    if (stopping || assistantWork) return;
    assistantWork = processAssistantRequest().catch(() => console.error('[assistant-worker] Check saved request state')).finally(() => { assistantWork = undefined; });
  }, 2000);
  const heartbeat = async () => {
    try { await connection.set(workerReadyKey(), token, 'EX', 30); await connection.set(assistantReadyKey(), token, 'EX', 30); lastHeartbeat = Date.now(); }
    catch { lastHeartbeat = 0; }
  };
  await heartbeat();
  const timer = setInterval(() => void heartbeat(), 10_000);
  const health = createServer((request, response) => {
    if (request.url !== '/health') { response.writeHead(404).end(); return; }
    const ready = !stopping && connection.status === 'ready' && Date.now() - lastHeartbeat < 30_000;
    response.writeHead(ready ? 200 : 503, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    response.end(JSON.stringify({ ready, concurrency: RESEARCH_CONCURRENCY }));
  });
  health.listen(Number(process.env.RESEARCH_WORKER_PORT ?? 4318), '127.0.0.1');
  health.on('error', () => { console.error('[research-worker] Health listener unavailable'); void stop(1); });
  const stop = async (exitCode = 0) => {
    if (stopping) return;
    stopping = true; clearInterval(timer); clearInterval(assistantTimer); health.close();
    await connection.eval("if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) end return 0", 1, assistantReadyKey(), token).catch(() => undefined);
    await connection.eval("if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) end return 0", 1, workerReadyKey(), token).catch(() => undefined);
    // A forced service stop is recovered by BullMQ's stalled-job handling and Mongo leases.
    await assistantWork; await worker.close(); await queue.close(); await connection.quit(); process.exit(exitCode);
  };
  process.once('SIGTERM', () => void stop()); process.once('SIGINT', () => void stop());
  console.info('[research-worker] Ready');
}
void start().catch(() => { console.error('[research-worker] Startup failed; check Redis policy and worker configuration'); process.exit(1); });
