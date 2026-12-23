import { createHash } from 'node:crypto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { signature } from '@/lib/connectors/transport';
import { POST } from './route';

const state = vi.hoisted(() => ({
  models: vi.fn(), gateway: vi.fn(), release: vi.fn(), fetch: vi.fn(),
}));
vi.mock('@/lib/db/mongodb', () => ({ default: vi.fn() }));
vi.mock('@/lib/ai/engine/catalog', () => ({ listAvailableModels: state.models }));
vi.mock('@/lib/ai/rolePipeline/profiles', () => ({ gatewayFromModelProfile: state.gateway }));
vi.mock('@/lib/ai/control/dispatchLock', () => ({
  scheduleRogly: (run: () => Promise<void>) => run(), holdDispatchLock: vi.fn(), releaseDispatchLock: state.release,
}));
const endpoint = 'https://llm.rogly.net/v1/chat/completions';
const url = 'https://nucleas.app/api/webhooks/playbound-avatar';
const bytes = Buffer.from('RIFF....WEBPfixture');
const body = bytes.toString('base64');
const model = { profileId: 'local', model: 'Qwen3-VL', free: true, autoEligible: true, strengths: ['vision'] };
function call(payload = body, age = 0, signed = payload) {
  const t = String(Math.floor(Date.now() / 1000) - age);
  return POST(new Request(url, { method: 'POST', body: payload, headers: {
    'x-nucleas-timestamp': t, 'x-nucleas-signature': signature('test', t, 'POST', url, signed),
  } }));
}
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('NUCLEAS_ROUNDUP_SECRET', 'test');
  vi.stubGlobal('fetch', state.fetch);
  state.models.mockResolvedValue([model]);
  state.gateway.mockResolvedValue({ gateway: { endpoint, bearerToken: 'local' }, profile: { tier: 'local_remote' } });
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

it('rejects tampering, stale signatures, arbitrary URLs and oversized bodies before model selection', async () => {
  expect((await call(body, 0, 'other')).status).toBe(401);
  expect((await call(body, 300)).status).toBe(401);
  expect((await call('https://example.invalid')).status).toBe(400);
  expect((await call('a'.repeat(600001))).status).toBe(400);
  expect(state.models).not.toHaveBeenCalled();
});
it.each(['SAFE', 'BLOCK'])('returns only a bound %s decision from Rogly', async verdict => {
  state.fetch.mockResolvedValue(Response.json({ choices: [{ message: { content: verdict }, finish_reason: 'stop' }] }));
  const res = await call();
  expect(await res.json()).toEqual({ verdict, sha256: createHash('sha256').update(bytes).digest('hex') });
  expect(state.models).toHaveBeenCalledWith({ roglyOnly: true });
  expect(state.fetch).toHaveBeenCalledWith(endpoint, expect.objectContaining({ redirect: 'error', body: expect.stringContaining(body) }));
  expect(state.release).toHaveBeenCalledTimes(1);
});
it('never calls paid, text-only, or redirected credentials', async () => {
  state.models.mockResolvedValueOnce([{ ...model, free: false }, { ...model, strengths: ['chat'] }]);
  expect((await call()).status).toBe(503);
  expect(state.gateway).not.toHaveBeenCalled();
  state.gateway.mockResolvedValueOnce({ gateway: { endpoint: endpoint + '.invalid' }, profile: { tier: 'local_remote' } });
  expect((await call()).status).toBe(503);
  expect(state.fetch).not.toHaveBeenCalled();
});
it.each([['SAFE', 'length'], ['probably SAFE', 'stop'], ['BLOCK or SAFE', 'stop']])('fails closed on %s / %s', async (content, finish_reason) => {
  state.fetch.mockResolvedValue(Response.json({ choices: [{ message: { content }, finish_reason }] }));
  expect((await call()).status).toBe(503);
  expect(state.fetch).toHaveBeenCalledTimes(1);
  expect(state.release).toHaveBeenCalledTimes(1);
});
