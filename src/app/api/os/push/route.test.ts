import { expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { POST } from './route';

const exists = vi.hoisted(() => vi.fn());
vi.mock('@/lib/models/PushDevice', () => ({ PushDevice: { exists } }));
vi.mock('@/lib/companies/osRouteContext', () => ({
  requireCompanyViewer: async () => ({ userId: 'me', organizationId: 'org' }),
}));
vi.mock('@/lib/push/send', () => ({}));

it.each([true, false])('checks the signed-in user and organization before showing browser alerts as active (%s)', async active => {
  exists.mockResolvedValueOnce(active ? { _id: 'device' } : null);
  const endpoint = 'https://example.org/push/123';
  const result = await POST(new NextRequest('https://nucleas.app/api/os/push', {
    method: 'POST',
    body: JSON.stringify({ checkEndpoint: endpoint, userId: 'other', organizationId: 'other' }),
  }));
  expect(exists).toHaveBeenLastCalledWith({ endpoint, userId: 'me', organizationId: 'org' });
  expect(await result.json()).toEqual({ active });
});
