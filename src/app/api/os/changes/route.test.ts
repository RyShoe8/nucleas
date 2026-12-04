import { beforeEach, expect, it, vi } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';
const m = vi.hoisted(() => ({ viewer: vi.fn(), redis: vi.fn(), mget: vi.fn() }));
vi.mock('@/lib/companies/osRouteContext', () => ({ requireCompanyViewer: m.viewer }));
vi.mock('@/lib/redis/client', () => ({ redisClient: m.redis, redisPrefix: () => 'nucleas:test' }));
import { GET } from './route';
beforeEach(() => { vi.clearAllMocks(); m.viewer.mockResolvedValue({ organizationId: 'org', userId: 'ryan' }); m.redis.mockResolvedValue({ mget: m.mget }); m.mget.mockResolvedValue(['v1', 'v2']); });
it('requires authentication before opening Redis', async () => {
  m.viewer.mockResolvedValue(new NextResponse(null, { status: 401 }));
  expect((await GET(new NextRequest('https://nucleas.test/api/os/changes'))).status).toBe(401);
  expect(m.redis).not.toHaveBeenCalled();
});
it('uses only the current organization and user, and closes on cancellation', async () => {
  const abort = new AbortController();
  const response = await GET(new NextRequest('https://nucleas.test/api/os/changes?userId=kelly', { signal: abort.signal }));
  const reader = response.body!.getReader();
  const first = await reader.read();
  expect(new TextDecoder().decode(first.value)).toBe('event: changed\ndata: {}\n\n');
  expect(m.mget).toHaveBeenCalledWith('nucleas:test:changes:org:organization', 'nucleas:test:changes:org:ryan');
  abort.abort(); expect((await reader.read()).done).toBe(true);
});
it('disables optional streaming when Redis is unavailable', async () => {
  m.redis.mockResolvedValue(null);
  expect((await GET(new NextRequest('https://nucleas.test/api/os/changes'))).status).toBe(204);
});
