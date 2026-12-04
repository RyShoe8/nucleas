// Server-side, read-only preflight. Never print configuration values or decrypted credentials.
const fs = require('node:fs');
const crypto = require('node:crypto');
const mongoose = require('mongoose');
const Redis = require('ioredis');
async function main() {
  const config = JSON.parse(fs.readFileSync('/run/nucleas-research.json', 'utf8'));
  let redis;
  try {
    redis = new Redis(config.NUCLEAS_REDIS_URL, { lazyConnect: true, maxRetriesPerRequest: 0, connectTimeout: 5000, commandTimeout: 5000, retryStrategy: () => null });
    redis.on('error', () => {}); await redis.connect(); await redis.ping();
    const reported = await redis.config('GET', 'maxmemory-policy').catch(() => []);
    const policy = reported[1] || (await redis.info('memory')).match(/^maxmemory_policy:([^\r\n]+)$/m)?.[1]?.trim();
    if (policy !== 'noeviction') { console.error('Redis requires a verified noeviction policy'); process.exitCode = 1; return; }
    await mongoose.connect(config.MONGODB_URI, { serverSelectionTimeoutMS: 10000, maxPoolSize: 1 });
    const profiles = await mongoose.connection.db.collection('aimodelprofiles').find({ enabled: true }, { projection: { secretCiphertext: 1 } }).limit(100).toArray();
    const secret = config.AI_MODEL_SECRETS_KEY?.trim() || config.NEXTAUTH_SECRET;
    const key = crypto.createHash('sha256').update(`ai-model-secrets:${secret}`).digest();
    let checked = 0;
    for (const profile of profiles) {
      const buffer = Buffer.from(profile.secretCiphertext, 'base64url');
      const decipher = crypto.createDecipheriv('aes-256-gcm', key, buffer.subarray(0, 12));
      decipher.setAuthTag(buffer.subarray(12, 28)); decipher.update(buffer.subarray(28)); decipher.final(); checked++;
    }
    if (!checked) throw Error('No enabled provider credentials to verify');
    console.log(JSON.stringify({ databaseReachable: true, redisReachable: true, noeviction: true, credentialsVerified: checked }));
  } finally { redis?.disconnect(); await mongoose.disconnect(); }
}
main().catch(error => { console.error('Read-only worker verification failed:', error.name); process.exitCode = 1; });
