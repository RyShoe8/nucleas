import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import mongoose, { Types } from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server-core';
const worker = vi.hoisted(() => vi.fn());
vi.mock('@/lib/ai/tools/browserClient', async importOriginal => ({ ...await importOriginal<typeof import('@/lib/ai/tools/browserClient')>(), browserWorkerCall: worker }));
vi.mock('@/lib/ai/tools/browseRouter', () => ({ isBrowserWorkerConfigured: () => true }));
vi.mock('@/lib/companies/companyProfile', () => ({ isCompanyManager: (v: { role: string }) => ['Administrator', 'Manager'].includes(v.role), getCompanyProfile: async () => ({ name: 'Business', websites: ['https://business.org/'] }) }));
import { Job, JobRun } from '@/lib/models/Job';
import { LinkOpportunity } from '@/lib/models/LinkOpportunity';
import { executeLinkSubmission, processLinkSubmissions, requestLinkSubmission } from './linkSubmissionService';
import { BrowserWorkerError } from '@/lib/ai/tools/browserClient';
import type { CompanyViewer } from '@/lib/companies/companyProfile';

let database: MongoMemoryServer;
const org = new Types.ObjectId(), company = new Types.ObjectId(), user = new Types.ObjectId();
const viewer: CompanyViewer = { organizationId: org, userId: String(user), employeeId: null, role: 'Administrator' };
beforeAll(async () => { database = await MongoMemoryServer.create(); await mongoose.connect(database.getUri('link_submission_test')); await LinkOpportunity.init(); }, 120_000);
afterAll(async () => { await mongoose.disconnect(); await database.stop(); });
beforeEach(async () => {
    await Promise.all([Job.deleteMany({}), JobRun.deleteMany({}), LinkOpportunity.deleteMany({})]);
    worker.mockReset().mockResolvedValue({ status: 'submitted', message: 'Receipt confirmed.', url: 'https://directory.org/thanks', confirmation: 'Your listing has been submitted' });
});
async function fixture(options: { mode?: string; dryRun?: boolean; status?: string; cost?: string; target?: string; old?: boolean; issues?: unknown[] } = {}) {
    const job = await Job.create({ organizationId: org, companyId: company, createdByUserId: user, request: 'Find legitimate listings', status: 'active', design: { skill: 'link_building' }, linkBuilding: { submission: options.mode ?? 'manual', listings: 'include_paid', enabledAt: new Date(Date.now() - 60_000) } });
    const run = await JobRun.create({ organizationId: org, companyId: company, jobId: job._id, status: 'completed', startedAt: new Date(Date.now() - (options.old ? 120_000 : 1000)), dryRun: options.dryRun ?? false, review: { verdict: 'pass' }, issues: options.issues ?? [] });
    const row = await LinkOpportunity.create({ organizationId: org, companyId: company, jobId: job._id, runId: run._id, status: options.status ?? 'approved', fingerprint: String(new Types.ObjectId()), opportunityUrl: 'https://directory.org/add', targetUrl: options.target ?? 'https://business.org/', values: { submission_copy: 'Business offers useful tools.', listing_cost: options.cost ?? 'free' }, sources: ['https://directory.org/add'] });
    return { jobId: String(job._id), id: String(row._id), runId: run._id };
}

describe('durable link submission delivery', () => {
    it('requires management permission, tenant access and opportunity approval', async () => {
        const f = await fixture({ status: 'recommended' });
        expect(await requestLinkSubmission({ ...viewer, role: 'User' }, f.jobId, f.id)).toMatchObject({ ok: false, status: 403 });
        expect(await requestLinkSubmission({ ...viewer, organizationId: new Types.ObjectId() }, f.jobId, f.id)).toMatchObject({ ok: false, status: 404 });
        expect(await requestLinkSubmission(viewer, f.jobId, f.id)).toMatchObject({ ok: false, status: 409 });
        expect(worker).not.toHaveBeenCalled();
    });
    it('claims once across concurrent requests and executors, and saves confirmation', async () => {
        const f = await fixture();
        const requests = await Promise.all([requestLinkSubmission(viewer, f.jobId, f.id), requestLinkSubmission(viewer, f.jobId, f.id)]);
        expect(requests.filter(result => result.ok)).toHaveLength(1);
        await Promise.all([executeLinkSubmission(f.id), executeLinkSubmission(f.id)]);
        expect(worker).toHaveBeenCalledTimes(1);
        expect(await LinkOpportunity.findById(f.id).lean()).toMatchObject({ status: 'submitted', submission: { state: 'submitted', receipt: { confirmation: 'Your listing has been submitted' } } });
        expect(await requestLinkSubmission(viewer, f.jobId, f.id)).toMatchObject({ ok: false, status: 409 });
    });
    it('prevents the same listing being sent by a second job, even with a different target page', async () => {
        const first = await fixture(), second = await fixture({ target: 'https://business.org/features' });
        expect(await requestLinkSubmission(viewer, first.jobId, first.id)).toMatchObject({ ok: true });
        expect(await requestLinkSubmission(viewer, second.jobId, second.id)).toMatchObject({ ok: false, status: 409 });
    });
    it('does not retry an interrupted write', async () => {
        const f = await fixture();
        worker.mockRejectedValueOnce(Error('Timeout'));
        await requestLinkSubmission(viewer, f.jobId, f.id);
        await executeLinkSubmission(f.id);
        expect(await LinkOpportunity.findById(f.id).lean()).toMatchObject({ status: 'approved', submission: { state: 'uncertain' } });
        expect(await requestLinkSubmission(viewer, f.jobId, f.id)).toMatchObject({ ok: false, status: 409 });
        await processLinkSubmissions();
        expect(worker).toHaveBeenCalledTimes(1);
    });
    it('keeps an outdated worker as a retryable manual fallback, not an uncertain send', async () => {
        const f = await fixture();
        worker.mockRejectedValueOnce(new BrowserWorkerError('Not found', 404));
        await requestLinkSubmission(viewer, f.jobId, f.id);
        await executeLinkSubmission(f.id);
        expect(await LinkOpportunity.findById(f.id).lean()).toMatchObject({ submission: { state: 'manual', message: expect.stringContaining('needs the listing-submission update') } });
        expect(await requestLinkSubmission(viewer, f.jobId, f.id)).toMatchObject({ ok: true });
    });
    it('leaves paid listings and links outside the company for manual action', async () => {
        for (const options of [{ cost: 'paid' }, { target: 'https://unrelated.org/' }]) {
            const f = await fixture(options);
            await requestLinkSubmission(viewer, f.jobId, f.id);
            await executeLinkSubmission(f.id);
            const row = await LinkOpportunity.findById(f.id).lean();
            expect(row?.submission?.state).toBe('manual');
            expect(row?.submission?.key).toBeUndefined();
        }
        expect(worker).not.toHaveBeenCalled();
    });
    it('automatic delivery handles future clean live runs, excluding samples, old results and unresolved issues', async () => {
        const good = await fixture({ mode: 'automatic' });
        await fixture({ mode: 'automatic', dryRun: true });
        await fixture({ mode: 'automatic', old: true });
        await fixture({ mode: 'automatic', issues: [{ problem: 'Unverified price' }] });
        await processLinkSubmissions();
        expect(worker).toHaveBeenCalledTimes(1);
        expect((await LinkOpportunity.findById(good.id).lean())?.status).toBe('submitted');
    });
    it('honors switching automatic submission off before a queued attempt', async () => {
        const f = await fixture({ mode: 'automatic' });
        await requestLinkSubmission(viewer, f.jobId, f.id);
        await LinkOpportunity.updateOne({ _id: f.id }, { $set: { 'submission.automatic': true } });
        await Job.updateOne({ _id: f.jobId }, { $set: { 'linkBuilding.submission': 'manual' } });
        await executeLinkSubmission(f.id);
        expect(worker).not.toHaveBeenCalled();
        expect((await LinkOpportunity.findById(f.id).lean())?.submission?.state).toBe('manual');
    });
});
