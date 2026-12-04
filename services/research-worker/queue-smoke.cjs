// Run only against the disposable `redis` container on an isolated Docker network.
// No production configuration, model calls, Mongo records or external work.
const { Queue, Worker } = require('bullmq');
const Redis = require('ioredis');
const { randomUUID } = require('node:crypto');
const assert = require('node:assert/strict');
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
async function main() {
  const connection = new Redis('redis://redis:6379', { maxRetriesPerRequest: null });
  const prefix = `nucleas-smoke-${randomUUID()}`;
  const queue = new Queue('research', { connection, prefix });
  const workers = [];
  let active = 0, peak = 0, started = 0;
  const deadline = Date.now() + 30_000;
  async function until(check) { while (!await check()) { if (Date.now() > deadline) throw Error('Smoke test timed out'); await pause(100); } }
  try {
    await queue.setGlobalConcurrency(3);
    const processJob = async job => {
      active++; peak = Math.max(peak, active); started++;
      try { await pause(100); if (job.name === 'retry' && job.attemptsMade === 0) throw Error('Expected retry'); return job.id; }
      finally { active--; }
    };
    for (let i = 0; i < 2; i++) workers.push(new Worker('research', processJob, { connection, prefix, concurrency: 3, stalledInterval: 1000 }));
    await Promise.all(workers.map(w => w.waitUntilReady()));
    for (let i = 0; i < 8; i++) await queue.add('normal', { runId: i }, { jobId: `run-${i}` });
    await queue.add('normal', { runId: 0 }, { jobId: 'run-0' });
    await queue.add('retry', {}, { jobId: 'retry', attempts: 3, backoff: { type: 'fixed', delay: 100 } });
    await queue.add('delayed', {}, { jobId: 'delayed-run', delay: 250 });
    await until(async () => (await queue.getJobCounts('completed')).completed === 10);
    assert.ok(peak <= 3 && peak > 1, `Unexpected global concurrency: ${peak}`);
    assert.equal(started, 11, 'Stable IDs deduplicate, and the failing attempt retries once');
    await Promise.all(workers.splice(0).map(w => w.close()));
    let interrupted = false;
    const abandoned = new Worker('research', async () => { interrupted = true; return new Promise(() => {}); }, { connection, prefix, lockDuration: 1000, stalledInterval: 1000 });
    workers.push(abandoned); await abandoned.waitUntilReady();
    await queue.add('recover', {}, { jobId: 'recover' }); await until(() => interrupted);
    await abandoned.close(true); workers.pop();
    const recovery = new Worker('research', processJob, { connection, prefix, lockDuration: 1000, stalledInterval: 1000 });
    workers.push(recovery); await recovery.waitUntilReady();
    await until(async () => (await queue.getJob('recover')).getState().then(s => s === 'completed'));
    console.log(JSON.stringify({ ok: true, peakConcurrency: peak, deduplication: true, retries: true, delayed: true, interruptedWorkerRecovered: true }));
  } finally {
    await Promise.all(workers.map(w => w.close(true)));
    await queue.obliterate({ force: true }); await queue.close(); await connection.quit();
  }
}
main().catch(error => { console.error('Isolated queue smoke test failed:', error.message); process.exit(1); });
