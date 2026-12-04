import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import mongoose, { Types } from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server-core';
import { NavigationPreference } from '@/lib/models/NavigationPreference';
import { listNavigationPreferences, saveNavigationPreference, navigationPreferenceInput } from './navigationLearning';
import type { CompanyViewer } from '@/lib/companies/companyProfile';
vi.mock('@/lib/companies/companyProfile', () => ({ getCompanyProfile: async (_v: unknown, id: string) => id === 'denied' ? null : ({ id }) }));
let mongo: MongoMemoryServer;
const org = new Types.ObjectId(), companyId = new Types.ObjectId().toString();
const viewer: CompanyViewer = { userId: 'first', organizationId: org, employeeId: null, role: 'User' };
beforeAll(async () => { mongo = await MongoMemoryServer.create(); await mongoose.connect(mongo.getUri()); await NavigationPreference.init(); });
beforeEach(async () => { await NavigationPreference.deleteMany({}); });
afterAll(async () => { await mongoose.disconnect(); await mongo.stop(); });
it('remembers a correction only for the same user, organization and company', async () => {
    await saveNavigationPreference(viewer, companyId, { phrase: 'Our subscribers', section: 'analytics', metric: 'contacts_total' });
    expect(await listNavigationPreferences(viewer, companyId)).toMatchObject([{ phrase: 'our subscribers', metric: 'contacts_total' }]);
    expect(await listNavigationPreferences({ ...viewer, userId: 'second' }, companyId)).toEqual([]);
    expect(await listNavigationPreferences({ ...viewer, organizationId: new Types.ObjectId() }, companyId)).toEqual([]);
    expect(await listNavigationPreferences(viewer, new Types.ObjectId().toString())).toEqual([]);
});
it('updates the same phrase without duplicate rules, and removing it restores default behavior', async () => {
    await saveNavigationPreference(viewer, companyId, { phrase: 'audience', section: 'analytics', metric: 'contacts_total' });
    await saveNavigationPreference(viewer, companyId, { phrase: 'Audience', section: 'analytics', metric: 'users_new' });
    expect(await NavigationPreference.countDocuments()).toBe(1);
    expect(await listNavigationPreferences(viewer, companyId)).toMatchObject([{ metric: 'users_new' }]);
    await NavigationPreference.deleteMany({ organizationId: org, userId: viewer.userId, companyId });
    expect(await listNavigationPreferences(viewer, companyId)).toEqual([]);
});
it('rejects inaccessible companies and invented metric/section mappings', async () => {
    await expect(saveNavigationPreference(viewer, 'denied', { phrase: 'x', section: 'analytics' })).rejects.toThrow('Company not found');
    expect(navigationPreferenceInput.safeParse({ phrase: 'audience', section: 'analytics', metric: 'secret_password' }).success).toBe(false);
    expect(navigationPreferenceInput.safeParse({ phrase: 'audience', section: 'work', metric: 'contacts_total' }).success).toBe(false);
});
