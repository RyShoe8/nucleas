import 'server-only';
import Redis from 'ioredis';

/** Never log the URL: it includes credentials. Preview deployments never share production keys. */
export function redisPrefix(): string {
  const env = process.env.VERCEL_ENV ?? process.env.NODE_ENV ?? 'development';
  return `nucleas:${env}${env === 'preview' ? `:${process.env.VERCEL_DEPLOYMENT_ID ?? 'local'}` : ''}`;
}
let client: Redis | undefined;
let connecting: Promise<Redis | null> | undefined;
let retryAfter = 0;
export async function redisClient(): Promise<Redis | null> {
  const url = process.env.NUCLEAS_REDIS_URL?.trim();
  if (!url || Date.now() < retryAfter) return null;
  if (client?.status === 'ready') return client;
  if (connecting) return connecting;
  connecting = (async () => {
    client?.disconnect();
    const next = new Redis(url, { lazyConnect: true, enableOfflineQueue: false, connectTimeout: 1500, commandTimeout: 1500, maxRetriesPerRequest: 0, retryStrategy: () => null });
    next.on('error', () => { /* Callers use the durable fallback. Never emit credential-bearing errors. */ });
    client = next;
    try { await next.connect(); return next; }
    catch { next.disconnect(); retryAfter = Date.now() + 30_000; return null; }
    finally { connecting = undefined; }
  })();
  return connecting;
}
