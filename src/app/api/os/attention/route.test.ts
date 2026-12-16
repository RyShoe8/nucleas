import { beforeEach, expect, it, vi } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';
const mocks = vi.hoisted(() => ({ viewer: vi.fn(), items: vi.fn(), update: vi.fn() }));
vi.mock('@/lib/companies/osRouteContext', () => ({ requireCompanyViewer: mocks.viewer }));
vi.mock('@/lib/attention/service', () => ({ attentionFor: mocks.items }));
vi.mock('@/lib/models/AttentionSnooze', () => ({ AttentionSnooze: { updateOne: mocks.update } }));
vi.mock('@/lib/models/AttentionPreference',()=>({AttentionPreference:{updateOne:mocks.update}}));
import { POST, PUT } from './route';
const request = (body: unknown) => new NextRequest('https://nucleas.app/api/os/attention', { method: 'POST', body: JSON.stringify(body) });
beforeEach(() => { vi.clearAllMocks(); mocks.viewer.mockResolvedValue({ organizationId: 'org', userId: 'me' }); mocks.items.mockResolvedValue([{ id: 'run:1' }]); mocks.update.mockResolvedValue({}); });
it.each([1, 3, 7])('saves a %i-day snooze in the authenticated user scope', async days => {
 const start = Date.now();
 expect((await POST(request({ itemId: 'run:1', days, userId: 'someone-else' }))).status).toBe(200);
 const [scope, update] = mocks.update.mock.calls[0];
 expect(scope).toEqual({ organizationId: 'org', userId: 'me', itemId: 'run:1' });
 expect(update.$set.until.getTime()).toBeGreaterThanOrEqual(start + days * 86400000);
 expect(update.$set.until.getTime()).toBeLessThanOrEqual(Date.now() + days * 86400000);
});
it('rejects unsupported durations and invisible requests without writing', async () => {
 expect((await POST(request({ itemId: 'run:1', days: 2 }))).status).toBe(400);
 expect((await POST(request({ itemId: 'another-user-item', days: 1 }))).status).toBe(404);
 expect(mocks.update).not.toHaveBeenCalled();
});
it('requires authentication', async () => {
 mocks.viewer.mockResolvedValue(NextResponse.json({}, { status: 401 }));
 expect((await POST(request({ itemId: 'run:1', days: 1 }))).status).toBe(401);
 expect(mocks.update).not.toHaveBeenCalled();
});

it('saves sound only for the viewer without changing the next email digest',async()=>{
 expect((await PUT(request({soundEnabled:false,userId:'someone-else'}))).status).toBe(200);
 expect(mocks.update.mock.calls[0].slice(0,2)).toEqual([{organizationId:'org',userId:'me'},{$set:{soundEnabled:false}}]);
 expect((await PUT(request({soundEnabled:'false'}))).status).toBe(400);
});
