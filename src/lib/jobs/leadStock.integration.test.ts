import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import mongoose, { Types } from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server-core';

vi.mock('server-only', () => ({}));
const mocks = vi.hoisted(() => ({ chat: vi.fn(), models: vi.fn(), select: vi.fn() }));
vi.mock('@/lib/ai/companyChat', () => ({ attemptCompanyCredentialChat: mocks.chat }));
vi.mock('@/lib/ai/engine/catalog', () => ({ listAvailableModels: mocks.models }));
vi.mock('@/lib/ai/engine/select', () => ({ readEngineSettings: async () => ({}), selectModel: mocks.select }));
vi.mock('@/lib/companies/archive', () => ({ archivedCompanyIds: async () => [] }));
vi.mock('@/lib/companies/companyProfile', () => ({ loadCompanyViewer: async () => ({}), getCompanyProfile: async () => ({ name: 'PlayBound', description: 'Game discovery' }), listCompanyProfiles: async () => [{ relationship: 'owned', domain: 'tailnote.io' }] }));

import { Job, JobRun } from '@/lib/models/Job';
import { LinkOpportunity } from '@/lib/models/LinkOpportunity';
import { LinkProspect } from '@/lib/models/LinkProspect';
import { checkDirectoryLeads, checkSpotlightLeads, stockLeads, STOCK_TARGET, waitForLead } from './leadStock';
import { linkProspectContext, readyProspects, seedLinkProspects, setProspectAside } from './linkProspects';
import type { Judge, ReadPage } from './opportunityPages';
import { CHECKED_METHOD, ResearchEvidence, researchReserve, spotlightReady } from './researchEvidence';

const scope = { organizationId: new Types.ObjectId(), companyId: new Types.ObjectId() };
const company = { name: 'PlayBound', description: 'Game discovery' };
const passage = 'Submit your website to our free directory of gaming resources.';
const read: ReadPage = async url => ({ ok: true, page: { url, finalUrl: url, title: 'Directory', description: '', text: passage, controls: [], submissionLinks: [] } });
const pass: Judge = async () => ({ verdict: 'pass', reason: 'It accepts gaming resources through a free public form.', passage: 1 });
let replica: MongoMemoryReplSet;
beforeAll(async () => {
  replica = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: 'wiredTiger', ip: '127.0.0.1' } });
  await mongoose.connect(replica.getUri('nucleas_lead_stock_test'));
  await LinkProspect.init();
}, 120_000);
afterAll(async () => { await mongoose.disconnect(); await replica?.stop(); });
beforeEach(async () => {
  vi.clearAllMocks();
  await Promise.all([Job.deleteMany({}), JobRun.deleteMany({}), LinkProspect.deleteMany({}), LinkOpportunity.deleteMany({}), ResearchEvidence.deleteMany({})]);
});

describe('directory stock', () => {
  it('fills up to the target with saved evidence, then stops', async () => {
    const judge = vi.fn(pass);
    for (let i = 0; i < 4; i++) await checkDirectoryLeads(scope, { read, judge, company });
    const ready = await readyProspects(scope);
    expect(ready).toHaveLength(STOCK_TARGET);
    expect(judge).toHaveBeenCalledTimes(STOCK_TARGET);
    expect(ready[0].ready?.evidence).toContain(passage);
  });

  it('offers a run the checked leads alone, and drops one that stops loading', async () => {
    await checkDirectoryLeads(scope, { read, judge: pass, company });
    const context = await linkProspectContext(scope, read);
    expect(context).toContain('CHECKED DIRECTORIES');
    expect(context).not.toContain('UNVERIFIED LEADS');
    expect(context).toContain('passedCheck');
    const before = (await readyProspects(scope)).length;
    await linkProspectContext(scope, async () => ({ ok: false, status: 503, reason: 'Down' }));
    expect((await readyProspects(scope)).length).toBeLessThan(before);
  });

  it('rests a site that did not pass, without ruling it out, and keeps the queue when no reviewer answers', async () => {
    await checkDirectoryLeads(scope, { read, judge: async () => ({ verdict: 'fail', reason: 'It charges for every listing.' }), company });
    const rested = await LinkProspect.find({ ...scope, setAsideUntil: { $gt: new Date() } }).lean();
    expect(rested).toHaveLength(4);
    expect(rested[0]).toMatchObject({ status: 'unavailable', reason: 'It charges for every listing.' });
    expect(await LinkProspect.countDocuments({ ...scope, status: 'ineligible' })).toBe(0);
    expect(await checkDirectoryLeads(scope, { read, judge: async () => null, company })).toBe(0);
    expect(await LinkProspect.countDocuments({ ...scope, setAsideUntil: { $gt: new Date() } })).toBe(4);
  });

  it('takes a lead out of stock once it is used, set aside, stale, or paid when only free is allowed', async () => {
    await checkDirectoryLeads({ ...scope, linkBuilding: { submission: 'manual', listings: 'include_paid', review: 'needed' } }, { read, judge: pass, company });
    expect(await readyProspects(scope)).toHaveLength(0);
    await LinkProspect.updateMany(scope, { $set: { 'ready.allowPaid': false } });
    const [first, second] = await readyProspects(scope);
    await LinkOpportunity.create({ ...scope, jobId: new Types.ObjectId(), runId: new Types.ObjectId(), fingerprint: 'x', opportunityUrl: first.url, status: 'submitted', values: { opportunity_type: 'Directory' } });
    await setProspectAside(scope, second.url!, 'Unclear.');
    expect(await readyProspects(scope)).toHaveLength(2);
    expect(await readyProspects(scope, new Date(Date.now() + 15 * 86400000))).toHaveLength(0);
  });
});

describe('spotlight stock', () => {
  const spotlight = { ...scope, skill: 'signature_outreach' };
  const lead = (domain: string) => ResearchEvidence.create({ ...spotlight, domain, name: domain, website: `https://${domain}/`, pageStatus: 'opened', checkedAt: new Date(), facts: [{ field: 'bluesky', value: `https://bsky.app/profile/${domain}`, source: `https://${domain}/`, method: 'Link found on the official homepage' }] });
  const fact = { field: 'team', value: 'We are a team of 4', source: 'https://leaf.com/about', method: CHECKED_METHOD, checkedAt: new Date() };

  it('keeps checking a company until a fact is confirmed, and rests one that never yields any', async () => {
    await lead('leaf.com');
    const ask = vi.fn(async () => ({ text: '{}', tools: ['web_fetch'] }));
    for (let i = 0; i < 4; i++) await checkSpotlightLeads(spotlight, new Set(), { ask, logo: async () => null, verify: async (_scope, row) => ({ confirmed: [], rejected: [], facts: row.facts ?? [] }) });
    expect(ask).toHaveBeenCalledTimes(3);
    expect(await researchReserve(spotlight, new Set())).toHaveLength(0);
    // An unavailable model is not the company's fault.
    await lead('oak.com');
    await checkSpotlightLeads(spotlight, new Set(), { ask: async () => null, logo: async () => null });
    expect(await ResearchEvidence.findOne({ domain: 'oak.com' }).lean()).not.toHaveProperty('staleRuns');
  });

  it('finds the logo on the homepage without asking a model', async () => {
    const row = await lead('leaf.com');
    await ResearchEvidence.updateOne({ _id: row._id }, { $push: { facts: fact } });
    const ask = vi.fn();
    expect(await checkSpotlightLeads(spotlight, new Set(), { ask, logo: async () => 'https://leaf.com/logo.png' })).toBe(1);
    expect(ask).not.toHaveBeenCalled();
    expect(spotlightReady((await researchReserve(spotlight, new Set()))[0])).toBe(true);
  });

  it('is ready with a linked profile, a logo and one confirmed fact, until a run fails on it', () => {
    const bluesky = { field: 'bluesky', method: 'Link found on the official homepage' };
    expect(spotlightReady({ facts: [bluesky] })).toBe(false);
    expect(spotlightReady({ facts: [fact] })).toBe(false);
    const logo = { field: 'logo', method: CHECKED_METHOD };
    expect(spotlightReady({ facts: [bluesky, fact] })).toBe(false);
    expect(spotlightReady({ facts: [bluesky, fact, logo] })).toBe(true);
    expect(spotlightReady({ facts: [bluesky, fact, logo], qualificationGap: 'No logo.', lastTried: new Date(Date.now() + 1000) })).toBe(false);
  });
});

describe('background pass', () => {
  const design = { skill: 'link_building', title: 'Link building', category: 'marketing', instructions: 'Find one legitimate directory for this company.', fields: [{ key: 'opportunity_url', label: 'Opportunity', type: 'url', required: true }],
    delivery: { method: 'nucleas', detail: '' }, schedule: { kind: 'daily', time: '09:00', timezone: 'UTC' }, safeguards: [], findings: [], questions: [] };
  const create = async () => {
    const job = await Job.create({ ...scope, createdByUserId: new Types.ObjectId(), request: 'Find links', status: 'active', design });
    await seedLinkProspects(scope);
    // Unreadable leads need no network and leave the queue after their check.
    await LinkProspect.updateMany(scope, { $set: { url: 'http://not-https.test/' } });
    return job;
  };

  it('uses free models only, records the count, and does not run twice at once', async () => {
    mocks.models.mockResolvedValue([{ profileId: 'p', model: 'paid', free: false }]);
    const job = await create();
    expect(await stockLeads()).toMatchObject({ jobs: 1, checked: 4 });
    expect(await stockLeads()).toMatchObject({ jobs: 0 });
    const row = await Job.findById(job._id).lean();
    expect(row?.leadStock).toMatchObject({ ready: 0 });
    expect(row?.leadStock?.unchecked).toBeGreaterThan(100);
    expect(mocks.chat).not.toHaveBeenCalled();
    expect(row?.updatedAt).toEqual(job.updatedAt);
  });

  it('says so when nothing is left, and lets the run search for itself', async () => {
    const job = await create();
    await LinkProspect.updateMany(scope, { $set: { status: 'ineligible' } });
    await stockLeads();
    const row = await Job.findById(job._id).lean();
    expect(row?.leadStock?.exhaustedAt).toBeInstanceOf(Date);
    expect(await waitForLead({ ...row!, leadStock: { checkedAt: new Date() } } as never, design as never)).toBeNull();
  });
});
