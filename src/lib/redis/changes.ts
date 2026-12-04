import 'server-only';
import { randomUUID } from 'node:crypto';
import { redisClient, redisPrefix } from './client';

/** Invalidation signals contain no work, email or personal information. Mongo remains authoritative. */
export function changeKey(org: string, user?: string) {
  return `${redisPrefix()}:changes:${encodeURIComponent(org)}:${user ? encodeURIComponent(user) : 'organization'}`;
}
export async function signalChange(org: string, user?: string): Promise<void> {
  const redis = await redisClient();
  if (redis) await redis.set(changeKey(org, user), randomUUID(), 'EX', 3600).catch(() => undefined);
}
