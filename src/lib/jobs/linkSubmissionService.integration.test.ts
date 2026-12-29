import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import mongoose, { Types } from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server-core';
const worker = vi.hoisted(() => vi.fn());
const screenshot=vi.hoisted(()=>vi.fn());
vi.mock('./listingScreenshot',()=>({findListingImages:screenshot}));
const support = vi.hoisted(() => vi.fn());
const ask = vi.hoisted(() => vi.fn());
const actor = vi.hoisted(() => vi.fn());
const profile = vi.hoisted(() => vi.fn());
vi.mock('@/lib/ai/engine/ask', () => ({ askEngine: ask }));
vi.mock('./linkSubmissionSupport', () => ({ linkSubmissionSupport: support }));
vi.mock('@/lib/ai/tools/browserClient', async importOriginal => ({ ...await importOriginal<typeof import('@/lib/ai/tools/browserClient')>(), browserWorkerCall: worker }));
vi.mock('@/lib/ai/tools/browserWorker', () => ({ isBrowserWorkerConfigured: () => true }));
vi.mock('@/lib/companies/companyProfile', () => ({ loadCompanyViewer: actor, isCompanyManager: (v: { role: string }) => ['Administrator', 'Manager'].includes(v.role), getCompanyProfile: profile }));
import { Job, JobRun } from '@/lib/models/Job';
import { WatchMailbox } from '@/lib/models/Watch';
import { LinkOpportunity } from '@/lib/models/LinkOpportunity';
import { LinkProspect } from '@/lib/models/LinkProspect';
import { allowLinkSubmissionRetry, executeLinkSubmission, processLinkSubmissions, requestLinkSubmission } from './linkSubmissionService';
import { listLinkOpportunities, updateLinkOpportunity } from './linkOpportunities';
import { linkBuildingConfigSchema, linkBuildingDesign } from './templates/linkBuilding';
import { BrowserWorkerError } from '@/lib/ai/tools/browserClient';
import type { CompanyViewer } from '@/lib/companies/companyProfile';

let database: MongoMemoryServer;
const org = new Types.ObjectId(), company = new Types.ObjectId(), user = new Types.ObjectId();
const mailboxId = new Types.ObjectId();
const submissionContact = { email: 'listings@business.org', inboxKind: 'watch' as const, inboxId: String(mailboxId) };
const viewer: CompanyViewer = { organizationId: org, userId: String(user), employeeId: null, role: 'Administrator' };
beforeAll(async () => { database = await MongoMemoryServer.create(); await mongoose.connect(database.getUri('link_submission_test')); await LinkOpportunity.init(); }, 120_000);
afterAll(async () => { await mongoose.disconnect(); await database.stop(); });
beforeEach(async () => {
    await Promise.all([Job.deleteMany({}), JobRun.deleteMany({}), LinkOpportunity.deleteMany({}), LinkProspect.deleteMany({}), WatchMailbox.deleteMany({})]);
    await WatchMailbox.create({ _id: mailboxId, organizationId: org, emailAddress: 'inbox@business.org', refreshTokenSealed: 'synthetic-test-token', status: 'connected' });
    worker.mockReset().mockResolvedValue({ state:'finished', result:{ status: 'submitted', message: 'Receipt confirmed.', url: 'https://directory.org/thanks', confirmation: 'Your listing has been submitted' } });
    support.mockReset().mockResolvedValue({ available: true, message: 'Available' });
    screenshot.mockReset().mockResolvedValue(null);
    ask.mockReset();
    actor.mockReset().mockResolvedValue(viewer);
    profile.mockReset().mockResolvedValue({ name: 'Business', websites: ['https://business.org/'] });
});
async function fixture(options: { mode?: string; dryRun?: boolean; status?: string; cost?: string; target?: string; old?: boolean; issues?: unknown[] } = {}) {
    const job = await Job.create({ organizationId: org, companyId: company, createdByUserId: user, request: 'Find legitimate listings', status: 'active', submissionContact, design: { skill: 'link_building' }, linkBuilding: { submission: options.mode ?? 'manual', listings: 'include_paid', enabledAt: new Date(Date.now() - 60_000) } });
    const run = await JobRun.create({ organizationId: org, companyId: company, jobId: job._id, status: 'completed', startedAt: new Date(Date.now() - (options.old ? 120_000 : 1000)), dryRun: options.dryRun ?? false, review: { verdict: 'pass' }, issues: options.issues ?? [] });
    const row = await LinkOpportunity.create({ organizationId: org, companyId: company, jobId: job._id, runId: run._id, status: options.status ?? 'approved', fingerprint: String(new Types.ObjectId()), opportunityUrl: 'https://directory.org/add', targetUrl: options.target ?? 'https://business.org/', values: { submission_copy: 'Business offers useful tools.', listing_cost: options.cost ?? 'free' }, sources: ['https://directory.org/add'] });
    return { jobId: String(job._id), id: String(row._id), runId: run._id };
}

describe('durable link submission delivery', () => {
    it('stops a queued submission when its requester loses manager access', async () => {
        const f = await fixture();
        await requestLinkSubmission(viewer, f.jobId, f.id);
        actor.mockResolvedValueOnce({ ...viewer, role: 'Employee' });
        await executeLinkSubmission(f.id);
        expect(worker).not.toHaveBeenCalled();
        expect((await LinkOpportunity.findById(f.id))?.submission?.message).toContain('permission has changed');
    });
    async function uncertainFixture(options: Parameters<typeof fixture>[0] = {}) {
        const f = await fixture(options);
        await requestLinkSubmission(viewer, f.jobId, f.id);
        worker.mockResolvedValueOnce({ state: 'finished', result: { status: 'uncertain', url: 'https://directory.org/details', message: 'Receipt could not be confirmed.', stop: { step: 2, title: 'Select competitors', url: 'https://directory.org/details', reasons: ['Another step appeared.'], alerts: [], headings: [], buttons: [], nextAction: 'Check the destination.', browserSession: 'closed' }, fields: [{ label: 'Name', value: 'Business' }] } });
        await executeLinkSubmission(f.id);
        return { ...f, row: (await LinkOpportunity.findById(f.id).lean())! };
    }
    it.each(['approved', 'saved'] as const)('unlocks a checked %s attempt without sending, preserves its receipt, and waits for Submit', async status => {
        const f = await uncertainFixture({ mode: 'automatic' });
        if (status === 'saved') await updateLinkOpportunity(viewer, f.jobId, f.id, { status });
        const before = (await LinkOpportunity.findById(f.id).lean())!;
        expect(await allowLinkSubmissionRetry(viewer, f.jobId, f.id, { checked: true, expectedUpdatedAt: before.updatedAt.toISOString() })).toMatchObject({ ok: true });
        const unlocked = (await LinkOpportunity.findById(f.id).lean())!;
        expect(unlocked).toMatchObject({ status, submission: { state: 'manual', key: before.submission!.key, automatic: false }, history: expect.arrayContaining([expect.objectContaining({ userId: user, submission: before.submission })]) });
        expect(unlocked.submission?.receipt).toBeUndefined();
        const view = (await listLinkOpportunities(new Types.ObjectId(f.jobId)))[0];
        expect(view.previousSubmissions).toHaveLength(1);
        expect(view.previousSubmissions![0]).toMatchObject({ retryAllowedBy: String(user), submission: { state: 'uncertain', receipt: before.submission!.receipt, contact: submissionContact } });
        expect(view.previousSubmissions![0].submission).not.toHaveProperty('key');
        worker.mockClear();
        await processLinkSubmissions();
        expect(worker).not.toHaveBeenCalled();
        expect(await requestLinkSubmission(viewer, f.jobId, f.id)).toMatchObject({ ok: true });
        await executeLinkSubmission(f.id);
        expect(worker).toHaveBeenCalledTimes(1);
        const final = (await LinkOpportunity.findById(f.id).lean())!;
        expect(final.submission?.state).toBe('submitted');
        expect(final.submission?.attemptId).not.toBe(before.submission?.attemptId);
        expect(final.history.find(entry => entry.submission)?.submission).toEqual(before.submission);
    });
    it('requires explicit checking and the current revision, and rejects repeated or stale retry requests', async () => {
        const f = await uncertainFixture();
        const expectedUpdatedAt = f.row.updatedAt.toISOString();
        expect(await allowLinkSubmissionRetry(viewer, f.jobId, f.id, { expectedUpdatedAt })).toMatchObject({ ok: false, status: 400 });
        expect(await allowLinkSubmissionRetry(viewer, f.jobId, f.id, { checked: true, expectedUpdatedAt: 'invalid' })).toMatchObject({ ok: false, status: 400 });
        expect(await allowLinkSubmissionRetry(viewer, f.jobId, f.id, { checked: true, expectedUpdatedAt: new Date(f.row.updatedAt.getTime() - 1000).toISOString() })).toMatchObject({ ok: false, status: 409 });
        const requests = await Promise.all([0, 1].map(() => allowLinkSubmissionRetry(viewer, f.jobId, f.id, { checked: true, expectedUpdatedAt })));
        expect(requests.filter(result => result.ok)).toHaveLength(1);
        expect((await LinkOpportunity.findById(f.id).lean())!.history.filter(entry => entry.submission)).toHaveLength(1);
        expect(await allowLinkSubmissionRetry(viewer, f.jobId, f.id, { checked: true, expectedUpdatedAt })).toMatchObject({ ok: false, status: 409 });
    });
    it('requires management and company access in the same organization', async () => {
        const f = await uncertainFixture(), input = { checked: true, expectedUpdatedAt: f.row.updatedAt.toISOString() };
        expect(await allowLinkSubmissionRetry({ ...viewer, role: 'User' }, f.jobId, f.id, input)).toMatchObject({ ok: false, status: 403 });
        expect(await allowLinkSubmissionRetry({ ...viewer, organizationId: new Types.ObjectId() }, f.jobId, f.id, input)).toMatchObject({ ok: false, status: 404 });
        expect(await allowLinkSubmissionRetry(viewer, String(new Types.ObjectId()), f.id, input)).toMatchObject({ ok: false, status: 404 });
        profile.mockResolvedValueOnce(null);
        expect(await allowLinkSubmissionRetry(viewer, f.jobId, f.id, input)).toMatchObject({ ok: false, status: 404 });
        await Job.updateOne({ _id: f.jobId }, { $set: { status: 'archived' } });
        expect(await allowLinkSubmissionRetry(viewer, f.jobId, f.id, input)).toMatchObject({ ok: false, status: 409 });
        expect((await LinkOpportunity.findById(f.id).lean())?.submission?.state).toBe('uncertain');
    });
    it.each(['queued', 'submitting', 'manual', 'submitted'])('never reopens a %s attempt', async state => {
        const f = await fixture();
        await LinkOpportunity.updateOne({ _id: f.id }, { $set: { 'submission.state': state } });
        const row = (await LinkOpportunity.findById(f.id).lean())!;
        expect(await allowLinkSubmissionRetry(viewer, f.jobId, f.id, { checked: true, expectedUpdatedAt: row.updatedAt.toISOString() })).toMatchObject({ ok: false, status: 409 });
        expect(worker).not.toHaveBeenCalled();
    });
    it.each(['submitted', 'live'])('does not reopen an opportunity already marked %s', async status => {
        const f = await uncertainFixture();
        await LinkOpportunity.updateOne({ _id: f.id }, { $set: { status } });
        const row = (await LinkOpportunity.findById(f.id).lean())!;
        expect(await allowLinkSubmissionRetry(viewer, f.jobId, f.id, { checked: true, expectedUpdatedAt: row.updatedAt.toISOString() })).toMatchObject({ ok: false, status: 409 });
    });
    it('retains the destination reservation so another job cannot submit the same listing', async () => {
        const f = await uncertainFixture();
        await allowLinkSubmissionRetry(viewer, f.jobId, f.id, { checked: true, expectedUpdatedAt: f.row.updatedAt.toISOString() });
        const other = await fixture();
        expect(await requestLinkSubmission(viewer, other.jobId, other.id)).toMatchObject({ ok: false, status: 409, error: expect.stringContaining('Another job') });
    });
    it('ignores a late response from an older attempt while the authorized replacement is running', async () => {
        const f = await fixture();
        let finishOld!: (value: unknown) => void, finishNew!: (value: unknown) => void;
        let oldStarted!: () => void, newStarted!: () => void;
        const oldReady = new Promise<void>(resolve => { oldStarted = resolve; }), newReady = new Promise<void>(resolve => { newStarted = resolve; });
        worker.mockImplementationOnce(() => { oldStarted(); return new Promise(resolve => { finishOld = resolve; }); });
        worker.mockImplementationOnce(() => { newStarted(); return new Promise(resolve => { finishNew = resolve; }); });
        await requestLinkSubmission(viewer, f.jobId, f.id);
        const oldRun = executeLinkSubmission(f.id); await oldReady;
        await LinkOpportunity.updateOne({ _id: f.id }, { $set: { 'submission.state': 'uncertain' } });
        const old = (await LinkOpportunity.findById(f.id).lean())!;
        await allowLinkSubmissionRetry(viewer, f.jobId, f.id, { checked: true, expectedUpdatedAt: old.updatedAt.toISOString() });
        await requestLinkSubmission(viewer, f.jobId, f.id);
        const newRun = executeLinkSubmission(f.id); await newReady;
        finishOld({ state: 'finished', result: { status: 'uncertain', url: 'https://directory.org/old', message: 'Late old receipt' } });
        await oldRun;
        const current = (await LinkOpportunity.findById(f.id).lean())!;
        expect(current.submission?.state).toBe('submitting');expect(current.submission?.attemptId).not.toBe(old.submission?.attemptId);
        expect(current.submission?.receipt).toBeUndefined();
        finishNew({ state: 'finished', result: { status: 'submitted', url: 'https://directory.org/thanks', message: 'New receipt', confirmation: 'Your listing has been submitted' } });
        await newRun;
        expect((await LinkOpportunity.findById(f.id).lean())?.submission?.message).toBe('New receipt');
    });
    it('runs two queued submissions concurrently without sending either twice', async () => {
        const first = await fixture(), second = await fixture();
        await LinkOpportunity.updateOne({ _id: second.id }, { $set: { opportunityUrl: 'https://another-directory.org/add' } });
        await requestLinkSubmission(viewer, first.jobId, first.id);
        await requestLinkSubmission(viewer, second.jobId, second.id);
        let release!: () => void, started = 0;
        const bothStarted = new Promise<void>(resolve => { release = resolve; });
        worker.mockImplementation(async () => {
            if (++started === 2) release();
            await bothStarted;
            return { state: 'finished', result: { status: 'submitted', url: 'https://directory.org/thanks', message: 'Receipt confirmed.', confirmation: 'Your listing has been submitted' } };
        });
        expect(await processLinkSubmissions()).toBe(2);
        expect(worker).toHaveBeenCalledTimes(2);
        const rows = await LinkOpportunity.find({ _id: { $in: [first.id, second.id] } }).lean();
        expect(rows.every(row => row.status === 'submitted')).toBe(true);
    });
    it('distinguishes an interrupted preparation from a possible send and never retries either blindly', async()=>{
        const prep=await fixture(), possible=await fixture();
        for(const [id,state] of [[prep.id,'preparing'],[possible.id,'possible']]){
            await LinkOpportunity.updateOne({_id:id},{$set:{'submission.state':'submitting','submission.writeState':state,'submission.startedAt':new Date(Date.now()-60*60_000)}});
        }
        await processLinkSubmissions(0);
        expect((await LinkOpportunity.findById(prep.id).lean())?.submission).toMatchObject({state:'manual',writeState:'unsent'});
        expect((await LinkOpportunity.findById(possible.id).lean())?.submission).toMatchObject({state:'uncertain',writeState:'possible'});
        expect(worker).not.toHaveBeenCalled();
    });
    it('ignores a late receipt from a worker that lost ownership',async()=>{
        const f=await fixture();
        await requestLinkSubmission(viewer,f.jobId,f.id);
        worker.mockImplementationOnce(async()=>{
            const row=await LinkOpportunity.findById(f.id).lean();
            expect(row?.submission?.writeState).toBe('possible');
            await LinkOpportunity.updateOne({_id:f.id},{$set:{'submission.state':'uncertain'}});
            return {state:'finished',result:{status:'submitted',message:'Received',confirmation:'Listing received'}};
        });
        await executeLinkSubmission(f.id);
        expect((await LinkOpportunity.findById(f.id).lean())?.submission?.state).toBe('uncertain');
        expect((await requestLinkSubmission(viewer,f.jobId,f.id)).ok).toBe(false);
        expect(worker).toHaveBeenCalledTimes(1);
    });
    it('keeps a valid longer session active but recovers a genuinely abandoned attempt without retrying it', async () => {
        const active = await fixture(), abandoned = await fixture();
        await LinkOpportunity.updateOne({ _id: active.id }, { $set: { 'submission.state': 'submitting', 'submission.startedAt': new Date(Date.now()-6*60_000) } });
        await LinkOpportunity.updateOne({ _id: abandoned.id }, { $set: { 'submission.state': 'submitting', 'submission.startedAt': new Date(Date.now()-13*60_000) } });
        await processLinkSubmissions();
        expect((await LinkOpportunity.findById(active.id).lean())?.submission?.state).toBe('submitting');
        expect((await LinkOpportunity.findById(abandoned.id).lean())?.submission?.state).toBe('uncertain');
        expect(worker).not.toHaveBeenCalled();
    });
    it('snapshots the job email before dispatch and preserves it after settings change', async () => {
        const f = await fixture();
        await LinkOpportunity.updateOne({ _id: f.id }, { $set: { 'values.submission_fields': [{ label: 'Contact email', value: 'guessed@business.org' }] } });
        expect(await requestLinkSubmission(viewer, f.jobId, f.id)).toMatchObject({ ok: true });
        await Job.updateOne({ _id: f.jobId }, { $set: { 'submissionContact.email': 'new@business.org' } });
        await executeLinkSubmission(f.id);
        expect(worker.mock.calls[0][1]).toMatchObject({ contactEmail: submissionContact.email, fields: expect.arrayContaining([{ label: 'Contact email', value: submissionContact.email }]) });
        expect(await LinkOpportunity.findById(f.id).lean()).toMatchObject({ submission: { contact: submissionContact, receipt: { submissionContact } } });
        expect(JSON.stringify(worker.mock.calls)).not.toContain('synthetic-test-token');
    });
    it('requires setup for existing jobs and stops if the selected inbox disconnects after queuing', async () => {
        const f = await fixture();
        await Job.updateOne({ _id: f.jobId }, { $unset: { submissionContact: '' } });
        expect(await requestLinkSubmission(viewer, f.jobId, f.id)).toMatchObject({ ok: false, status: 409, error: expect.stringContaining('submission email') });
        await Job.updateOne({ _id: f.jobId }, { $set: { submissionContact } });
        expect(await requestLinkSubmission(viewer, f.jobId, f.id)).toMatchObject({ ok: true });
        await WatchMailbox.updateOne({ _id: mailboxId }, { $set: { status: 'needs_reauth' } });
        await executeLinkSubmission(f.id);
        expect(worker).not.toHaveBeenCalled();
        expect(await LinkOpportunity.findById(f.id).lean()).toMatchObject({ submission: { state: 'manual', receipt: { submissionContact }, message: expect.stringContaining('Reconnect') } });
    });
    it.each(['submitted', 'rejected'] as const)('finishes a trial through its opportunity decision (%s)', async status => {
        const f = await fixture({ status: 'recommended', dryRun: true });
        const design = linkBuildingDesign(linkBuildingConfigSchema.parse({ projectId: String(new Types.ObjectId()), schedule: { kind: 'daily' } }));
        await Job.updateOne({ _id: f.jobId }, { $set: { status: 'testing', design } });
        await JobRun.updateOne({ _id: f.runId }, { $set: { status: 'needs_review' } });
        expect(await updateLinkOpportunity(viewer, f.jobId, f.id, { status })).toEqual({ ok: true });
        const job = await Job.findById(f.jobId).lean();
        expect(job?.status).toBe(status === 'submitted' ? 'ready' : 'proposed');
        if (status === 'submitted') expect(job?.nextRunAt).toBeInstanceOf(Date);
        else expect(job?.nextRunAt).toBeUndefined();
    });
    it('records manual submission directly from a recommendation without a separate approval', async () => {
        const f = await fixture({ status: 'recommended' });
        await JobRun.updateOne({ _id: f.runId }, { $set: { status: 'needs_review' } });
        expect(await updateLinkOpportunity(viewer, f.jobId, f.id, { status: 'submitted' })).toEqual({ ok: true });
        expect(await LinkOpportunity.findById(f.id).lean()).toMatchObject({ status: 'submitted', submission: { state: 'submitted', message: 'Marked as submitted by a manager.' } });
        expect(await JobRun.findById(f.runId).lean()).toMatchObject({ status: 'completed' });
        expect(await updateLinkOpportunity(viewer, f.jobId, f.id, { status: 'submitted', liveLinkUrl: 'https://directory.org/our-listing' })).toEqual({ ok: true });
        expect((await LinkOpportunity.findById(f.id).lean())?.liveLinkUrl).toBe('https://directory.org/our-listing');
        expect(worker).not.toHaveBeenCalled();
    });
    it('settles a reviewed run only after each recommendation has a decision, without approving saved items', async () => {
        const f = await fixture({ status: 'recommended' });
        await JobRun.updateOne({ _id: f.runId }, { $set: { status: 'needs_review' } });
        const sibling = await LinkOpportunity.create({ organizationId: org, companyId: company, jobId: f.jobId, runId: f.runId, status: 'recommended', fingerprint: 'other', opportunityUrl: 'https://other.org/add', targetUrl: 'https://business.org/', values: {}, sources: [] });
        expect(await updateLinkOpportunity(viewer, f.jobId, f.id, { status: 'saved' })).toEqual({ ok: true });
        expect((await JobRun.findById(f.runId).lean())?.status).toBe('needs_review');
        expect(await updateLinkOpportunity(viewer, f.jobId, String(sibling._id), { status: 'rejected' })).toEqual({ ok: true });
        expect((await JobRun.findById(f.runId).lean())?.status).toBe('completed');
        expect((await LinkOpportunity.findById(f.id).lean())?.status).toBe('saved');
        await processLinkSubmissions();
        expect(worker).not.toHaveBeenCalled();
    });
    it('does not allow decisions during a send, but can reconcile an uncertain send as manually confirmed', async () => {
        const f = await fixture();
        await requestLinkSubmission(viewer, f.jobId, f.id);
        expect(await updateLinkOpportunity(viewer, f.jobId, f.id, { status: 'submitted' })).toMatchObject({ ok: false, status: 409 });
        await LinkOpportunity.updateOne({ _id: f.id }, { $set: { 'submission.state': 'uncertain' } });
        expect(await requestLinkSubmission(viewer, f.jobId, f.id)).toMatchObject({ ok: false, status: 409 });
        expect(await updateLinkOpportunity(viewer, f.jobId, f.id, { status: 'submitted' })).toEqual({ ok: true });
        expect((await LinkOpportunity.findById(f.id).lean())?.submission?.state).toBe('submitted');
    });
    it('requires management permission and tenant access, and treats Submit as explicit approval', async () => {
        const f = await fixture({ status: 'recommended' });
        expect(await requestLinkSubmission({ ...viewer, role: 'User' }, f.jobId, f.id)).toMatchObject({ ok: false, status: 403 });
        expect(await requestLinkSubmission({ ...viewer, organizationId: new Types.ObjectId() }, f.jobId, f.id)).toMatchObject({ ok: false, status: 404 });
        await JobRun.updateOne({ _id: f.runId }, { $set: { status: 'needs_review' } });
        expect(await requestLinkSubmission(viewer, f.jobId, f.id)).toMatchObject({ ok: true });
        expect(await LinkOpportunity.findById(f.id).lean()).toMatchObject({ status: 'approved', submission: { state: 'queued', requestedBy: user } });
        expect(await JobRun.findById(f.runId).lean()).toMatchObject({ status: 'completed', decidedByUserId: user });
        expect(worker).not.toHaveBeenCalled();
    });
    it('checks worker compatibility before creating an attempt or approving the recommendation', async () => {
        const f = await fixture({ status: 'recommended' });
        support.mockResolvedValue({ available: false, reason: 'update_required', message: 'Automatic submission needs a worker update.' });
        expect(await requestLinkSubmission(viewer, f.jobId, f.id)).toMatchObject({ ok: false, status: 409 });
        expect(await LinkOpportunity.findById(f.id).lean()).toMatchObject({ status: 'recommended' });
        expect((await LinkOpportunity.findById(f.id).lean())?.submission).toBeUndefined();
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
    it.each([false,true])('resumes the original session with the same screenshot (legacy=%s)',async legacy=>{
        const f=await fixture();
        const image='https://business.org/platform.png';
        screenshot.mockResolvedValue({screenshots:legacy?[image]:[image,'https://business.org/view.png'],logo:legacy?undefined:'https://business.org/logo.png'});
        worker.mockResolvedValueOnce({state:'finished',result:{status:'manual',message:'Human review',url:'https://directory.org/add',handoff:{sessionId:'original-session',revision:3,expiresAt:new Date(Date.now()+900000).toISOString()}}});
        await requestLinkSubmission(viewer,f.jobId,f.id);
        await executeLinkSubmission(f.id);
        expect(worker.mock.calls[0][1].fields).toContainEqual({label:'Platform screenshot',value:image});
        if(!legacy)expect(worker.mock.calls[0][1].fields).toEqual(expect.arrayContaining([
            {label:'Logo',value:'https://business.org/logo.png'},
            {label:'Platform screenshot 2',value:'https://business.org/view.png'},
        ]));
        await LinkOpportunity.updateOne({_id:f.id},{$set:{'submission.state':'queued'},...(legacy?{$unset:{'submission.receipt.handoff.repositoryScreenshot':''}}:{})});
        if(!legacy)screenshot.mockResolvedValue({screenshots:['https://business.org/replacement.png']});
        await executeLinkSubmission(f.id);
        expect(worker.mock.calls[1][1]).toEqual({mode:'guided_step',sessionId:'original-session',revision:3,resume:true});
        expect(screenshot).toHaveBeenCalledTimes(legacy?2:1);
        expect((await LinkOpportunity.findById(f.id))?.submission?.state).toBe('submitted');
    });
    it('persists form-model decisions and costs on the existing run before performing the browser action', async () => {
        const f = await fixture();
        worker.mockReset().mockResolvedValueOnce({state:'waiting',sessionId:'opaque',revision:1,observation:{step:1,url:'https://directory.org/add',title:'Add a listing',headings:[],alerts:[],blockers:[],forms:[]}})
            .mockImplementationOnce(async()=>{
                expect(await JobRun.findById(f.runId).lean()).toMatchObject({costMicros:2300,modelPath:[expect.objectContaining({model:'planner',outcome:'handoff: Contact email is required.'})]});
                return {state:'finished',result:{status:'manual',url:'https://directory.org/add',message:'Contact email is required.'}};
            });
        ask.mockImplementation(async opts=>{
            opts.onAttempt({model:'planner',free:false,costMicros:2300});
            return {text:JSON.stringify({action:'handoff',reason:'Contact email is required.'})};
        });
        await requestLinkSubmission(viewer,f.jobId,f.id);
        await executeLinkSubmission(f.id);
        expect(await LinkOpportunity.findById(f.id).lean()).toMatchObject({submission:{state:'manual',receipt:{costMicros:2300,modelPath:[expect.objectContaining({model:'planner'})]}}});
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
        expect(await LinkOpportunity.findById(f.id).lean()).toMatchObject({ submission: { state: 'manual', message: expect.stringContaining('worker update') } });
        expect(await requestLinkSubmission(viewer, f.jobId, f.id)).toMatchObject({ ok: true });
    });
    it('moves on from a directory after two attempts it stopped, without asking a person or blaming it for our outages', async () => {
        const f = await fixture();
        const attempt = async () => { expect(await requestLinkSubmission(viewer, f.jobId, f.id)).toMatchObject({ ok: true }); await executeLinkSubmission(f.id); return LinkOpportunity.findById(f.id).lean(); };
        worker.mockRejectedValueOnce(new BrowserWorkerError('Not found', 404));
        await attempt();
        expect((await LinkProspect.findOne({ domain: 'directory.org' }).lean())?.stats?.failed).toBe(0);
        worker.mockResolvedValue({ state: 'finished', result: { status: 'manual', message: 'The form has no field for the website.', url: 'https://directory.org/add', stop: { step: 1, url: 'https://directory.org/add', title: 'Add', reasons: ['No website field.'], nextAction: '', headings: [], alerts: [], buttons: [] } } });
        expect((await attempt())?.submission?.movedOn).toBeUndefined();
        expect((await attempt())?.submission).toMatchObject({ state: 'manual', movedOn: true, message: expect.stringContaining('moved on to other directories') });
        expect(await LinkProspect.findOne({ domain: 'directory.org' }).lean()).toMatchObject({ status: 'retired', stats: { failed: 2 } });
        // A person can still choose to try it.
        expect(await requestLinkSubmission(viewer, f.jobId, f.id)).toMatchObject({ ok: true });
        expect((await LinkOpportunity.findById(f.id).lean())?.submission?.movedOn).toBeUndefined();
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
