import { beforeAll, afterAll, beforeEach, it, expect, vi } from 'vitest';
import mongoose, { Types } from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server-core';
const profile = vi.hoisted(() => vi.fn());
vi.mock('@/lib/companies/companyProfile', () => ({ getCompanyProfile: profile }));
import { reviewPresence, activeDeskCollaborations } from './collaboration';
import { OfficeCollaboration } from '@/lib/models/OfficeCollaboration';
import Employee from '@/lib/models/Employee';
import { Job } from '@/lib/models/Job';
import { CompanyTeam } from '@/lib/models/CompanyTeam';
import type { CompanyViewer } from '@/lib/companies/companyProfile';
let db: MongoMemoryServer;
const org = new Types.ObjectId(), user = new Types.ObjectId(), company = new Types.ObjectId();
const viewer: CompanyViewer = { organizationId: org, userId: String(user), employeeId: null, role: 'User' };
const first = '11111111-1111-4111-8111-111111111111', second = '22222222-2222-4222-8222-222222222222';
beforeAll(async () => { db = await MongoMemoryServer.create(); await mongoose.connect(db.getUri('office_presence')); await OfficeCollaboration.init(); });
afterAll(async () => { await mongoose.disconnect(); await db.stop(); });
beforeEach(async () => { await Promise.all([OfficeCollaboration.deleteMany({}), Employee.deleteMany({}), Job.deleteMany({}), CompanyTeam.deleteMany({})]); profile.mockResolvedValue({ id: String(company) }); });
async function setup() {
    const person = await Employee.create({ organizationId: String(org), userId: user, name: 'Ryan', role: 'Administrator' });
    const job = await Job.collection.insertOne({ organizationId: org, companyId: company, teamRole: 'marketing', request: 'Review content', status: 'active', design: { title: 'Content review' } });
    return { person, jobId: String(job.insertedId) };
}
it('uses the signed-in human and actual specialist, expires presence, and isolates other organizations', async () => {
    const { person, jobId } = await setup();
    const specialist = new Types.ObjectId();
    await CompanyTeam.create({ organizationId: org, companyId: company, role: 'marketing', remit: 'Growth', updatedBy: user, specialists: [{ _id: specialist, displayName: 'Finn', active: true, remit: 'Content' }] });
    await Job.updateOne({ _id: jobId }, { $set: { assignedMemberId: specialist } });
    const now = new Date();
    expect(await reviewPresence(viewer, { action: 'begin', sessionId: first, jobId }, now)).toBe(true);
    const [visit] = await activeDeskCollaborations(org, now);
    expect(visit).toMatchObject({ humanId: `human:${person._id}`, virtualId: `${company}:${specialist}`, title: 'Content review' });
    expect(await activeDeskCollaborations(new Types.ObjectId(), now)).toEqual([]);
    expect(await activeDeskCollaborations(org, new Date(+now + 90_001))).toEqual([]);
});
it('old windows cannot renew or close a newer review', async () => {
    const { jobId } = await setup();
    await reviewPresence(viewer, { action: 'begin', sessionId: first, jobId });
    await reviewPresence(viewer, { action: 'begin', sessionId: second, jobId });
    expect(await reviewPresence(viewer, { action: 'heartbeat', sessionId: first, jobId })).toBe(false);
    await reviewPresence(viewer, { action: 'end', sessionId: first, jobId });
    expect(await activeDeskCollaborations(org)).toHaveLength(1);
    await reviewPresence(viewer, { action: 'end', sessionId: second, jobId });
    expect(await activeDeskCollaborations(org)).toEqual([]);
});
it('cannot impersonate another employee, access another tenant, or visit an inaccessible company', async () => {
    const { jobId, person } = await setup();
    expect(await reviewPresence({ ...viewer, userId: String(new Types.ObjectId()), employeeId: String(person._id) }, { action: 'begin', sessionId: first, jobId })).toBe(false);
    expect(await reviewPresence({ ...viewer, organizationId: new Types.ObjectId() }, { action: 'begin', sessionId: first, jobId })).toBe(false);
    profile.mockResolvedValue(null);
    expect(await reviewPresence(viewer, { action: 'begin', sessionId: first, jobId })).toBe(false);
    expect(await OfficeCollaboration.countDocuments()).toBe(0);
});
