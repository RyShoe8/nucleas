import 'server-only';
import { randomUUID } from 'node:crypto';
import { redisClient, redisPrefix } from './client';
import { sha256Hex } from '@/lib/security/sha256';

// Fixed slots bound cache payloads to 16 MiB, irrespective of tenant count or key cardinality.
// A collision is a cache miss, never another tenant's value.
export const CACHE_SLOTS = 512;
export const CACHE_VALUE_BYTES = 32 * 1024;
export function cacheIdentity(scope: string, key: string) {
  const digest = sha256Hex(JSON.stringify([scope, key]));
  return { digest, slot: parseInt(digest.slice(0, 8), 16) % CACHE_SLOTS };
}
export async function cachedRead<T>(scope: string, key: string, compute: () => Promise<T>, ttlSeconds = 60): Promise<T> {
  const redis = await redisClient();
  if (!redis) return compute();
  const { digest, slot } = cacheIdentity(scope, key);
  const address = `${redisPrefix()}:cache:${slot}`;
  const lock = `${redisPrefix()}:cache-lock:${slot}`;
  const token = randomUUID();
  let owns = false;
  const read = async () => {
    const raw = await redis.get(address);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { digest: string; value: T };
    return parsed.digest === digest ? parsed : null;
  };
  try {
    const hit = await read(); if (hit) return hit.value;
    owns = (await redis.set(lock, token, 'EX', 30, 'NX')) === 'OK';
    if (!owns) {
      // Coalesce short read bursts only. Slow reads retain their existing Mongo cache and time limits.
      for (let i = 0; i < 3; i++) {
        await new Promise(resolve => setTimeout(resolve, 150));
        const hit = await read(); if (hit) return hit.value;
      }
    }
  } catch { /* Optional cache; authoritative read still runs. */ }
  try {
    const value = await compute();
    const encoded = JSON.stringify({ digest, value });
    if (Buffer.byteLength(encoded) <= CACHE_VALUE_BYTES) {
      await redis.set(address, encoded, 'EX', Math.max(1, Math.min(600, Math.floor(ttlSeconds)))).catch(() => undefined);
    }
    return value;
  } finally {
    if (owns) await redis.eval("if redis.call('GET',KEYS[1]) == ARGV[1] then return redis.call('DEL',KEYS[1]) end return 0", 1, lock, token).catch(() => undefined);
  }
}
