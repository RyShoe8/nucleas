import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import mongoose, { Types } from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server-core';
import { LinkProspect } from '@/lib/models/LinkProspect';
import { LinkOpportunity } from '@/lib/models/LinkOpportunity';
import { dueProspects, readyProspects, linkProspectContext, priorPlacementProblems, rememberProspectOutcome, setProspectAside, sitesSetAside } from './linkProspects';
import seeds from './directoryLeads.json';
let replica: MongoMemoryReplSet;
const scope = { organizationId: new Types.ObjectId(), companyId: new Types.ObjectId() };
beforeAll(async () => { replica = await MongoMemoryReplSet.create({ replSet: { count: 1 } }); await mongoose.connect(replica.getUri()); await LinkProspect.init(); }, 120000);
afterAll(async () => { await mongoose.disconnect(); await replica?.stop(); });
beforeEach(async () => { await Promise.all([LinkProspect.deleteMany({}), LinkOpportunity.deleteMany({})]); });
it('prioritizes standard platforms in existing queues while keeping fallback leads and exclusions', async () => {
  const now = new Date();
  await LinkProspect.insertMany(['niche.test', 'webwiki.com', 'unita.co'].map((domain, priority) =>
    ({ ...scope, domain, priority, status: domain === 'unita.co' ? 'used' : 'new' })));
  expect((await dueProspects(scope, 2, now)).map(p => p.domain)).toEqual(['webwiki.com', 'niche.test']);
  await LinkProspect.updateMany({ ...scope, status: 'new' }, { $set: { status: 'checked', 'ready.at': now, nextCheckAt: new Date(+now + 60000) } });
  expect((await readyProspects(scope, now)).map(p => p.domain)).toEqual(['webwiki.com', 'niche.test']);
});
it('imports source provenance and advances past checked leads instead of starting over', async () => {
  const visited: string[] = [];
  const read = async (url: string) => { visited.push(url); return { ok: false as const, status: 403, reason: 'Blocked' }; };
  const job = { ...scope, _id: new Types.ObjectId(), status: 'active', design: { skill: 'link_building' } };
  await linkProspectContext(job, read);
  const first = [...visited];
  await linkProspectContext(job, read);
  expect(visited).toHaveLength(12);
  expect(visited.slice(6).some(url => first.includes(url))).toBe(false);
  expect(await LinkProspect.countDocuments()).toBe(seeds.length);
  expect(await LinkProspect.exists({ _id: job._id })).toBeNull();
  expect((await LinkProspect.findOne({ ...scope, domain: 'webwiki.com' }).lean())?.sources).toHaveLength(2);
});
it('remembers company-specific ineligibility without excluding another company', async () => {
  const job = { ...scope, _id: new Types.ObjectId(), lastRunAt: new Date(), status: 'active' };
  await rememberProspectOutcome(job, 'https://itch.io/', 'This company cannot use the creator-upload placement.', 'ineligible');
  const records = [{ values: { opportunity_url: 'https://itch.io/games', opportunity_type: 'Directory' } }];
  expect(await priorPlacementProblems(job, records)).toHaveLength(1);
  expect(await priorPlacementProblems({ ...scope, companyId: new Types.ObjectId() }, records)).toEqual([]);
});
it('leaves an unverified site alone for longer each time, names it in the brief, and never rules it out', async () => {
  const now = new Date();
  for (const days of [14, 30, 90, 90]) {
    await setProspectAside(scope, 'https://www.browse.test/submit', 'No supporting passage was verified.', now);
    const row = await LinkProspect.findOne({ ...scope, domain: 'browse.test' }).lean();
    expect(row).toMatchObject({ status: 'unavailable', setAsideUntil: new Date(now.getTime() + days * 86400000) });
  }
  expect([...(await sitesSetAside(scope, ['https://browse.test/other', 'https://new.test/'])).keys()]).toEqual(['browse.test']);
  expect((await sitesSetAside({ ...scope, companyId: new Types.ObjectId() }, ['https://browse.test/'])).size).toBe(0);
  expect((await sitesSetAside(scope, ['https://browse.test/'], new Date(now.getTime() + 91 * 86400000))).size).toBe(0);
  const context = await linkProspectContext({ ...scope }, async () => ({ ok: false as const, status: 403, reason: 'Blocked' }));
  expect(context).toContain('Never return these sites: browse.test');
  await rememberProspectOutcome(scope, 'https://browse.test/', 'Paid only.', 'ineligible');
  await setProspectAside(scope, 'https://browse.test/', 'Unclear.');
  expect(await LinkProspect.findOne({ ...scope, domain: 'browse.test' }).lean()).toMatchObject({ status: 'ineligible', reason: 'Paid only.' });
});
it('deduplicates directory placements across jobs while allowing different forum threads', async () => {
  await LinkOpportunity.create({ ...scope, jobId: new Types.ObjectId(), runId: new Types.ObjectId(), fingerprint: 'existing', opportunityUrl: 'https://directory.test/add', status: 'submitted', values: { opportunity_type: 'Directory' } });
  expect(await priorPlacementProblems(scope, [{ values: { opportunity_url: 'https://directory.test/submit', opportunity_type: 'Directory' } }])).toHaveLength(1);
  expect(await priorPlacementProblems(scope, [{ values: { opportunity_url: 'https://forum.test/thread/2', opportunity_type: 'Forum' } }])).toEqual([]);
});
it('retires a lead that stays unreachable instead of rechecking it every day', async () => {
  const down = async () => ({ ok: false as const, status: 503, reason: 'Service unavailable' });
  const job = { ...scope, _id: new Types.ObjectId(), status: 'active' };
  await linkProspectContext(job, down);
  const kept = await LinkProspect.findOne({ ...scope, status: 'unavailable' }).lean();
  await LinkProspect.updateMany({ ...scope, _id: { $ne: kept!._id } }, { $set: { status: 'used' } });
  expect(kept).toMatchObject({ failures: 1 });
  expect(kept!.nextCheckAt!.getTime() - kept!.checkedAt!.getTime()).toBe(86400000);
  for (const failures of [2, 3]) {
    await LinkProspect.updateOne({ _id: kept!._id }, { $set: { nextCheckAt: new Date(0) } });
    const context = await linkProspectContext(job, down);
    expect(context).toContain('Could not be read this run, so skip them');
    expect(context).not.toContain('Service unavailable');
    expect(await LinkProspect.findById(kept!._id).lean()).toMatchObject({ failures, status: failures === 3 ? 'ineligible' : 'unavailable' });
  }
  await LinkProspect.updateOne({ _id: kept!._id }, { $set: { nextCheckAt: new Date(0) } });
  const visited: string[] = [];
  const search = vi.fn().mockResolvedValue({ hits: [] });
  const context = await linkProspectContext(job, async (url: string) => { visited.push(url); return down(); }, search);
  expect(search).toHaveBeenCalledTimes(2);
  expect(context).toContain('Continue with fresh web searches');
  expect(visited).toEqual([]);
});

it('refills an empty queue without resetting cooldowns or exclusions', async () => {
  const until = new Date(Date.now() + 86400000);
  await LinkProspect.insertMany(seeds.map(seed => ({ ...scope, domain: new URL(seed.url).hostname.replace(/^www\./,''), status: 'unavailable', nextCheckAt: until })));
  await rememberProspectOutcome(scope, 'https://excluded.org/', 'Not eligible', 'ineligible');
  const search = vi.fn().mockResolvedValue({ hits: ['webwiki.com','excluded.org','newdirectory.org','newdirectory.org'].map(domain =>
    ({ title: 'Submit a site', url: 'https://' + domain + '/submit' })) });
  const visited: string[] = [];
  await linkProspectContext(scope, async url => { visited.push(url); return { ok: false, status: 404, reason: 'Unavailable' }; }, search);
  expect(visited).toEqual(['https://newdirectory.org/submit']);
  expect(await LinkProspect.findOne({ ...scope, domain: 'webwiki.com' }).lean()).toMatchObject({ nextCheckAt: until });
});
