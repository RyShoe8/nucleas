import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';
const mocks = vi.hoisted(() => ({ auth: vi.fn(), user: vi.fn(), employee: vi.fn(), owners: vi.fn(), db: vi.fn() }));
vi.mock('@/lib/auth/middleware', () => ({ requireAuth: mocks.auth }));
vi.mock('@/lib/db/mongodb', () => ({ default: mocks.db }));
vi.mock('@/lib/models/User', () => ({ default: { findById: () => ({ select: () => ({ lean: mocks.user }) }) } }));
vi.mock('@/lib/models/Employee', () => ({ default: { findOne: () => ({ select: () => ({ lean: mocks.employee }) }) } }));
vi.mock('@/lib/utils/apiHelpers', () => ({ getOrganizationUserIds: mocks.owners }));
import { requireOrganizationAccess } from './access';
const userId = 'a'.repeat(24), organizationId = 'org-a';
beforeEach(() => {
  vi.resetAllMocks();
  mocks.auth.mockResolvedValue({ userId }); mocks.user.mockResolvedValue({ organizationId });
  mocks.employee.mockResolvedValue({ _id: 'b'.repeat(24), role: 'User' }); mocks.owners.mockResolvedValue(['owner']);
});
describe('organization access', () => {
  it('authenticates before reading membership', async () => {
    mocks.auth.mockResolvedValue(NextResponse.json({}, { status: 401 }));
    await expect(requireOrganizationAccess(new NextRequest('https://nucleas.test/api/ai/ide/projects'))).rejects.toMatchObject({ status: 401 });
    expect(mocks.db).not.toHaveBeenCalled();
  });
  it('derives organization and role from membership rather than query parameters', async () => {
    expect(await requireOrganizationAccess(new NextRequest('https://nucleas.test/api/ai/ide/projects?organizationId=other&canManage=true')))
      .toMatchObject({ userId, organizationId, canManage: false });
    expect(mocks.owners).toHaveBeenCalledWith(userId, organizationId);
  });
  it('fails closed without organization membership', async () => {
    mocks.user.mockResolvedValue(null);
    await expect(requireOrganizationAccess(new NextRequest('https://nucleas.test/api/ai/ide/projects'))).rejects.toMatchObject({ status: 403 });
  });
});
