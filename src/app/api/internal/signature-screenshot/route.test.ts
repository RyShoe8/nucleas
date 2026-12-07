import { NextRequest } from 'next/server';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const put = vi.fn();
vi.mock('@vercel/blob', () => ({ put }));
vi.mock('@/lib/ai/tools/browserClient', () => ({ browserNavigate: vi.fn(), browserWorkerCall: vi.fn() }));

const jpeg = Buffer.from([255, 216, 255, 224, 0]);
const path = 'signature-concepts/aaa/bbb/0123456789abcdef01234567.jpg';
const request = (auth: string, target = path, body: Buffer = jpeg) =>
  new NextRequest(`https://nucleas.app/api/internal/signature-screenshot?path=${encodeURIComponent(target)}`, { method: 'POST', headers: { authorization: auth }, body: new Uint8Array(body) });

beforeEach(() => { vi.stubEnv('CRON_SECRET', 'secret'); put.mockReset().mockResolvedValue({ url: 'https://blob.example/x.jpg' }); });
afterEach(() => vi.unstubAllEnvs());

it('stores a signature screenshot for the worker', async () => {
  const { POST } = await import('./route');
  const response = await POST(request('Bearer secret'));
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ url: 'https://blob.example/x.jpg' });
  expect(put).toHaveBeenCalledWith(path, jpeg, expect.objectContaining({ access: 'public', contentType: 'image/jpeg' }));
});

it('refuses the wrong secret, other paths and non-JPEG bodies', async () => {
  const { POST } = await import('./route');
  expect((await POST(request('Bearer nope'))).status).toBe(401);
  expect((await POST(request('Bearer secret', 'other/x.jpg'))).status).toBe(400);
  expect((await POST(request('Bearer secret', path, Buffer.from('hello')))).status).toBe(400);
  expect(put).not.toHaveBeenCalled();
});
