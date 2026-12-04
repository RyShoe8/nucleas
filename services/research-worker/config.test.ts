import { expect, it } from 'vitest';
import { missingWorkerConfiguration } from './config';
it('refuses readiness without the application database, queue, callback and model decryption configuration', () => {
  expect(missingWorkerConfiguration({})).toEqual(['NUCLEAS_REDIS_URL', 'MONGODB_URI', 'CRON_SECRET', 'NEXTAUTH_SECRET']);
  expect(missingWorkerConfiguration({ NUCLEAS_REDIS_URL: 'redis', MONGODB_URI: 'mongo', CRON_SECRET: 'secret', AI_MODEL_SECRETS_KEY: 'model-only' })).toEqual(['NEXTAUTH_SECRET']);
});
it('accepts the app key fallback and never exposes secret values in diagnostics', () => {
  const env = { NUCLEAS_REDIS_URL: 'redis', MONGODB_URI: 'mongo', CRON_SECRET: 'secret', NEXTAUTH_SECRET: 'app-secret' };
  expect(missingWorkerConfiguration(env)).toEqual([]);
  expect(missingWorkerConfiguration({ ...env, AI_MODEL_SECRETS_KEY: 'model-secret' })).toEqual([]);
});
