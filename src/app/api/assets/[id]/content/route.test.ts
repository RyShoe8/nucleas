import { beforeEach, expect, it, vi } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';

const f = vi.hoisted(() => ({ auth: true, manager: false, allowed: true, asset: null as Record<string, unknown> | null, find: vi.fn() }));
vi.mock('@/lib/db/mongodb', () => ({ default: vi.fn() }));
vi.mock('@/lib/auth/middleware', () => ({ requireAuth: async () => f.auth ? { userId: 'a'.repeat(24) } : NextResponse.json({}, { status: 401 }) }));
vi.mock('@/lib/models/User', () => ({ default: { findById: async () => ({ organizationId: 'b'.repeat(24) }) } }));
vi.mock('@/lib/models/Asset', () => ({ default: { findOne: (...args: unknown[]) => { f.find(...args); return { select: () => ({ lean: async () => f.asset }) }; } } }));
vi.mock('@/lib/utils/apiHelpers', () => ({ getOrganizationUserIds: async () => ['a'.repeat(24)] }));
vi.mock('@/lib/assets/assetAccess', () => ({ getAssetSessionContext: async () => ({ isManagerOrAdmin: f.manager }), buildAssetAccessScope: async () => ({}), canAccessAsset: () => f.allowed }));
import { GET } from './route';
const read = (download = true) => GET(new NextRequest(`https://nucleas.test/api/assets/${'c'.repeat(24)}/content${download ? '?download=1' : ''}`), { params: Promise.resolve({ id: 'c'.repeat(24) }) });
beforeEach(() => { f.auth = true; f.manager = false; f.allowed = true; f.find.mockClear(); f.asset = { name: 'Brand reference', type: 'file', fileUrl: `data:application/pdf;base64,${Buffer.from('%PDF-test').toString('base64')}` }; });

it('downloads stored PDFs with attachment headers rather than embedding bytes in the Library', async () => {
    const r = await read();
    expect(r.status).toBe(200); expect(await r.text()).toBe('%PDF-test');
    expect(r.headers.get('Content-Type')).toBe('application/pdf');
    expect(r.headers.get('Content-Disposition')).toContain("filename*=UTF-8''Brand%20reference.pdf");
    expect(r.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(f.find).toHaveBeenCalledWith({ _id: 'c'.repeat(24), userId: { $in: ['a'.repeat(24)] } });
});
it('preserves image preview behavior and serves complete saved text on download', async () => {
    f.asset = { name: 'Image', fileUrl: 'data:image/png;base64,dGVzdA==' };
    const preview = await read(false); expect(preview.headers.get('Content-Type')).toBe('image/png'); expect(preview.headers.has('Content-Disposition')).toBe(false);
    f.asset = { name: 'Research notes', textContent: 'Long notes '.repeat(5000) };
    const download = await read(); expect(await download.text()).toBe(f.asset.textContent); expect(download.headers.get('Content-Disposition')).toContain('Research%20notes.txt');
});
it('rejects unauthenticated, inaccessible and other-organization assets before returning bytes', async () => {
    f.auth = false; expect((await read()).status).toBe(401); expect(f.find).not.toHaveBeenCalled();
    f.auth = true; f.allowed = false; expect((await read()).status).toBe(404);
    f.allowed = true; f.asset = null; expect((await read()).status).toBe(404);
});
it('uses attachment disposition even for active file content and sanitizes filenames', async () => {
    f.asset = { name: 'Bad\r\n/name', fileUrl: 'data:text/html;base64,PHNjcmlwdD4=' };
    const r = await read(); expect(r.headers.get('Content-Disposition')).toContain('attachment;'); expect(r.headers.get('Content-Disposition')).not.toMatch(/[\r\n]/);
});
