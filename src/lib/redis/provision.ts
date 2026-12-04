import { constants, createCipheriv, createHmac, publicEncrypt, randomBytes, timingSafeEqual } from 'node:crypto';

export const WORKER_KEYS = [
  'NUCLEAS_REDIS_URL', 'MONGODB_URI', 'CRON_SECRET', 'NEXTAUTH_SECRET', 'AI_MODEL_SECRETS_KEY', 'NUCLEAS_SECRETS_KEY',
  'NUCLEAS_AI_REMOTE_ENDPOINT', 'NUCLEAS_AI_REMOTE_BEARER_TOKEN', 'NUCLEAS_AI_REMOTE_MODEL',
  'NUCLEAS_BROWSER_WORKER_URL', 'NUCLEAS_BROWSER_WORKER_SECRET', 'NUCLEAS_EXECUTION_WORKER_URL', 'NUCLEAS_EXECUTION_WORKER_TOKEN',
  'SEARXNG_BASE_URL', 'BRAVE_SEARCH_API_KEY', 'GOOGLE_CSE_API_KEY', 'GOOGLE_CSE_ID', 'SERPER_API_KEY',
  'GITHUB_APP_ID', 'GITHUB_APP_PRIVATE_KEY', 'GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET',
  'NEXTAUTH_URL', 'NEXT_PUBLIC_APP_URL', 'APP_URL',
] as const;
export function provisioningSignature(secret: string, id: string, action: string, time: string, digest = '') {
  return createHmac('sha256', secret).update(['nucleas-research-provision-v1', id, action, time, digest].join('\n')).digest('hex');
}
export function authenticatedProvision(secret: string | undefined, id: string, action: string, time: string, signature: string, digest: string, now = Date.now()): boolean {
  if (!secret || !/^\d{13}$/.test(time) || Math.abs(now - Number(time)) > 300_000 || !/^[a-f0-9]{64}$/.test(signature)) return false;
  return timingSafeEqual(Buffer.from(signature, 'hex'), Buffer.from(provisioningSignature(secret, id, action, time, digest), 'hex'));
}
export function workerConfiguration(env: Readonly<Record<string, string | undefined>>) {
  const config: Record<string, string> = { NODE_ENV: 'production' };
  for (const key of WORKER_KEYS) if (env[key]?.trim()) config[key] = env[key]!;
  // Vercel Redis integrations may supply the unprefixed connection name.
  if (!config.NUCLEAS_REDIS_URL && env.REDIS_URL?.trim()) config.NUCLEAS_REDIS_URL = env.REDIS_URL;
  return config;
}
export function encryptWorkerConfiguration(config: Record<string, string>, publicKey: string, id: string) {
  const key = randomBytes(32), iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(id));
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(config)), cipher.final()]);
  return { id, wrappedKey: publicEncrypt({ key: publicKey, oaepHash: 'sha256', padding: constants.RSA_PKCS1_OAEP_PADDING }, key).toString('base64'),
    iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), ciphertext: ciphertext.toString('base64') };
}
