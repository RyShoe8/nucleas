import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import pin from '@/lib/redis/provision-pin.json';
import { provisioningSignature } from '@/lib/redis/provision';
const m = vi.hoisted(() => ({ connect: vi.fn(), grant: null as Record<string, unknown> | null }));
vi.mock('@/lib/db/mongodb', () => ({ default: m.connect }));
import { POST } from './route';
beforeEach(() => {
  vi.useFakeTimers(); vi.setSystemTime(Date.parse(pin.expiresAt) - 60_000); m.grant = null; m.connect.mockClear();
  vi.stubEnv('VERCEL_ENV', 'production'); vi.stubEnv('NUCLEAS_EXECUTION_WORKER_TOKEN', 'worker-key');
  for (const name of ['NUCLEAS_REDIS_URL', 'MONGODB_URI', 'CRON_SECRET', 'NEXTAUTH_SECRET']) vi.stubEnv(name, `secret-${name}`);
  m.connect.mockResolvedValue({ connection: { db: { collection: () => ({
    findOne: async () => m.grant,
    insertOne: async (record: Record<string, unknown>) => { m.grant = record; },
    updateOne: async (filter: Record<string, unknown>) => { if (m.grant?.state !== 'issued' || filter.digest !== m.grant.digest) return { modifiedCount: 0 }; m.grant.state = 'consumed'; delete m.grant.envelope; return { modifiedCount: 1 }; },
  }) } } });
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });
function request(action = 'issue', digest = '', secret = 'worker-key') {
  const time = String(Date.now());
  return new NextRequest('https://nucleas.app/api/internal/research-worker/provision', { method: 'POST', headers: { 'x-provision-time': time, 'x-provision-signature': provisioningSignature(secret, pin.id, action, time, digest) }, body: JSON.stringify({ action, digest }) });
}
it('rejects untrusted callers and non-production/expired deployments before database access', async () => {
  expect((await POST(request('issue', '', 'wrong'))).status).toBe(401); expect(m.connect).not.toHaveBeenCalled();
  vi.stubEnv('VERCEL_ENV', 'preview'); expect((await POST(request())).status).toBe(410);
  vi.stubEnv('VERCEL_ENV', 'production'); vi.setSystemTime(Date.parse(pin.expiresAt)); expect((await POST(request())).status).toBe(410);
  expect(m.connect).not.toHaveBeenCalled();
});
it('reuses an encrypted grant until acknowledged, then permanently refuses reissue', async () => {
  const first = await POST(request()); expect(first.status).toBe(200); const body = await first.json();
  expect(JSON.stringify(body)).not.toContain('secret-'); expect(JSON.stringify(m.grant)).not.toContain('secret-');
  expect(await (await POST(request())).json()).toEqual(body);
  expect((await POST(request('ack', 'incorrect'))).status).toBe(410);
  expect((await POST(request('ack', body.digest))).status).toBe(200);
  expect(m.grant).not.toHaveProperty('envelope'); expect((await POST(request())).status).toBe(410);
});
