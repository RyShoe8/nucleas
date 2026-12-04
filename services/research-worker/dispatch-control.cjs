// Pipe this script into `docker exec -i nucleas-research-worker node - status|enable|disable`.
const fs = require('node:fs');
const Redis = require('ioredis');
const { Queue } = require('bullmq');
async function main() {
  const action = process.argv[2] ?? 'status';
  if (!['status', 'enable', 'disable'].includes(action)) throw Error('Unknown command');
  const config = JSON.parse(fs.readFileSync('/run/nucleas-research.json', 'utf8'));
  const redis = new Redis(config.NUCLEAS_REDIS_URL, { maxRetriesPerRequest: 0, commandTimeout: 5000, retryStrategy: () => null });
  redis.on('error', () => {});
  const queue = new Queue('research-runs', { connection: redis, prefix: 'nucleas:production' });
  try {
    const ready = Boolean(await redis.get('nucleas:production:worker:research-ready'));
    if (action === 'enable') {
      const health = await fetch('http://127.0.0.1:4318/health', { signal: AbortSignal.timeout(5000) });
      if (!ready || !health.ok || !(await health.json()).ready) throw Error('Worker is not ready');
      await redis.set('nucleas:production:worker:research-enabled', '1');
    } else if (action === 'disable') await redis.del('nucleas:production:worker:research-enabled');
    const enabled = (await redis.get('nucleas:production:worker:research-enabled')) === '1';
    const counts = await queue.getJobCounts('wait', 'active', 'delayed', 'failed', 'completed');
    const memory = await redis.info('memory');
    console.log(JSON.stringify({ enabled, ready, counts, usedMemoryBytes: Number(memory.match(/^used_memory:(\d+)/m)?.[1] ?? 0) }));
  } finally { await queue.close(); await redis.quit(); }
}
main().catch(() => { console.error('Research dispatch control failed; no settings changed unless readiness was verified.'); process.exitCode = 1; });
