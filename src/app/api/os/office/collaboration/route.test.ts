import { beforeEach, expect, it, vi } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';
const mocks = vi.hoisted(() => ({ viewer: vi.fn(), presence: vi.fn() }));
vi.mock('@/lib/companies/osRouteContext', () => ({ requireCompanyViewer: mocks.viewer }));
vi.mock('@/lib/office/collaboration', () => ({ reviewPresence: mocks.presence }));
import { POST } from './route';

const viewer = { userId: 'a'.repeat(24), organizationId: 'b'.repeat(24), role: 'User' };
const input = { action: 'begin', sessionId: '11111111-1111-4111-8111-111111111111', jobId: 'c'.repeat(24) };
const request = (body: unknown) => new NextRequest('http://localhost/api/os/office/collaboration', { method: 'POST', body: JSON.stringify(body) });
beforeEach(() => { vi.resetAllMocks(); mocks.viewer.mockResolvedValue(viewer); mocks.presence.mockResolvedValue(true); });

it('requires authentication before recording presence', async () => {
    mocks.viewer.mockResolvedValue(NextResponse.json({ error: 'Unauthorized' }, { status: 401 }));
    expect((await POST(request(input))).status).toBe(401);
    expect(mocks.presence).not.toHaveBeenCalled();
});
it('rejects impersonated identities and invalid sessions', async () => {
    for (const extra of [{ userId: 'd'.repeat(24) }, { employeeId: 'd'.repeat(24) }, { organizationId: 'd'.repeat(24) }, { sessionId: 'invalid' }]) {
        expect((await POST(request({ ...input, ...extra }))).status).toBe(400);
    }
    expect(mocks.presence).not.toHaveBeenCalled();
});
it('derives the participant from the session and keeps presence responses private', async () => {
    const result = await POST(request(input));
    expect(result.status).toBe(200);
    expect(result.headers.get('Cache-Control')).toBe('private, no-store');
    expect(await result.json()).toEqual({ active: true });
    expect(mocks.presence).toHaveBeenCalledWith(viewer, input);
});
