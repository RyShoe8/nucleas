import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import mongoose, { Types } from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server-core';

vi.mock('server-only', () => ({}));
const company = vi.hoisted(() => ({ id: 'c'.repeat(24) }));
vi.mock('@/lib/companies/companyProfile', () => ({
  isCompanyManager: () => true,
  getCompanyProfile: async (_v: unknown, id: string) => (id === company.id ? { id, name: 'PlayBound' } : null),
  listCompanyProfiles: async () => [{ id: company.id, name: 'PlayBound' }],
}));
vi.mock('@/lib/building/builds', () => ({
  listBuilds: async () => [
    { id: 'b1', companyId: company.id, companyName: 'PlayBound', status: 'building', request: 'Add a sitemap', title: 'Add a sitemap', repository: { fullName: 'acme/site' }, startedAt: new Date().toISOString(), attempts: 1, result: null, error: null },
    { id: 'b2', companyId: company.id, companyName: 'PlayBound', status: 'proposed', request: 'Fix footer', title: 'Fix footer', repository: { fullName: 'acme/site' }, startedAt: null, attempts: 0, result: null, error: null },
    { id: 'b3', companyId: company.id, companyName: 'PlayBound', status: 'pr_opened', request: 'Done thing', title: 'Done thing', repository: { fullName: 'acme/site' }, startedAt: null, attempts: 1, result: null, error: null },
  ],
}));

import { ContentWatch, WatchItem, WatchMailbox } from '@/lib/models/Watch';
import { ArticleDraft } from '@/lib/models/ArticleDraft';
import { ReleaseRoundup } from '@/lib/models/ReleaseRoundup';
import { PropertyOverview } from '@/lib/models/PropertyOverview';
import { listActivity } from './activity';
import { completeWatchMailbox, WATCH_GMAIL_SCOPE } from '@/lib/watches/mailboxes';
import { listWatches } from '@/lib/watches/watches';
import { attentionFor } from '@/lib/attention/service';

let replica: MongoMemoryReplSet;
const org = new Types.ObjectId();
const viewer = { userId: String(new Types.ObjectId()), organizationId: org, employeeId: null, role: 'Manager' as const };

beforeAll(async () => {
  replica = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: 'wiredTiger', ip: '127.0.0.1' } });
  await mongoose.connect(replica.getUri('nucleas_activity_test'));
}, 120_000);

afterAll(async () => {
  await mongoose.disconnect();
  await replica?.stop();
});

beforeEach(async () => {
  await Promise.all([ContentWatch.deleteMany({}), WatchItem.deleteMany({}), WatchMailbox.deleteMany({}), ArticleDraft.deleteMany({}), PropertyOverview.deleteMany({}), ReleaseRoundup.deleteMany({})]);
});

describe('activity', () => {
  it('resolves the scanner attention item after OAuth reconnect, preserving history and unrelated failures', async () => {
    vi.stubEnv('NEXTAUTH_SECRET', 'test-watch-reconnection');
    vi.stubEnv('GOOGLE_MAIL_CLIENT_ID', 'test-client');
    vi.stubEnv('GOOGLE_MAIL_CLIENT_SECRET', 'test-secret');
    try {
      const emailAddress = 'scanner@example.org';
      const mailbox = await WatchMailbox.create({ organizationId: org, emailAddress, refreshTokenSealed: 'old', status: 'needs_reauth' });
      const base = { organizationId: org, createdByUserId: viewer.userId, companyId: company.id, mailboxId: mailbox._id, description: 'deals', lastScanAt: new Date(Date.now() - 60_000), lastScanOk: false, lastScanError: 'Google access was revoked or expired.' };
      const watch = await ContentWatch.create({ ...base, name: 'Inbox scanner', lastScanLog: [{ at: base.lastScanAt, step: 'error', detail: base.lastScanError }] });
      const paused = await ContentWatch.create({ ...base, name: 'Paused scanner', active: false });
      await ContentWatch.create({ ...base, name: 'Other scan error', lastScanError: 'Gmail returned 503' });
      const otherBox = await WatchMailbox.create({ organizationId: org, emailAddress: 'other@example.org', refreshTokenSealed: 'old', status: 'needs_reauth' });
      await ContentWatch.create({ ...base, name: 'Other inbox', mailboxId: otherBox._id });
      const outsider = await WatchMailbox.create({ organizationId: new Types.ObjectId(), emailAddress, refreshTokenSealed: 'private', status: 'needs_reauth' });
      expect((await listActivity(viewer)).find(i => i.title === watch.name)).toMatchObject({ group: 'failed', status: 'Reconnect inbox' });
      const owner = { ...viewer, userId: String(org), role: 'Administrator' as const };
      expect((await attentionFor(owner)).some(i => i.title === watch.name)).toBe(true);
      const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json({ access_token: 'test-access', refresh_token: 'test-refresh', scope: WATCH_GMAIL_SCOPE })).mockResolvedValueOnce(Response.json({ emailAddress }));
      expect(await completeWatchMailbox(viewer, { code: 'test-code', redirectUri: 'https://nucleas.app/api/os/content/gmail/callback' }, fetcher)).toEqual({ ok: true, emailAddress });
      const items = await listActivity(viewer);
      expect(items.find(i => i.title === watch.name)).toMatchObject({ group: 'set', status: 'Reconnected' });
      expect(items.find(i => i.title === 'Other scan error')).toMatchObject({ group: 'failed', status: 'Scan failed' });
      expect(items.find(i => i.title === 'Other inbox')).toMatchObject({ group: 'failed', status: 'Reconnect inbox' });
      expect(items.find(i => i.title === paused.name)).toBeUndefined();
      const attention = await attentionFor(owner);
      expect(attention.some(i => i.title === watch.name)).toBe(false);
      expect(attention.some(i => i.title === 'Other scan error')).toBe(true);
      expect(await ContentWatch.findById(paused._id).lean()).toMatchObject({ active: false });
      expect(await ContentWatch.findById(watch._id).lean()).toMatchObject({ lastScanOk: false, lastScanError: base.lastScanError, lastScanAt: base.lastScanAt, lastScanLog: [{ detail: base.lastScanError }] });
      expect((await listWatches(viewer))?.find(w => w.id === String(watch._id))).toMatchObject({ mailboxStatus: 'connected', scanRecoveryPending: true });
      expect(await WatchMailbox.findById(outsider._id).lean()).toMatchObject({ status: 'needs_reauth' });
      await ContentWatch.updateOne({ _id: watch._id }, { $set: { lastScanAt: new Date(Date.now() + 1000), lastScanNeedsReauth: false, lastScanError: 'Google token endpoint returned 500' } });
      expect((await listActivity(viewer)).find(i => i.title === watch.name)).toMatchObject({ group: 'failed', status: 'Scan failed' });
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('shows roundup work and reviews in All jobs with company context and hides published history', async () => {
    await ReleaseRoundup.create({ organizationId: org, companyId: company.id, createdByUserId: viewer.userId, status: 'draft', title: 'Update ready', idempotencyKey: 'review' });
    await ReleaseRoundup.create({ organizationId: new Types.ObjectId(), companyId: company.id, createdByUserId: viewer.userId, status: 'draft', title: 'Other organization', idempotencyKey: 'private' });
    await ReleaseRoundup.create({ organizationId: org, companyId: company.id, createdByUserId: viewer.userId, active: false, status: 'published', title: 'Published', idempotencyKey: 'done' });
    const rows = (await listActivity(viewer as never)).filter(item => item.kind === 'roundup');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ title: 'Update ready', group: 'you', category: 'content', open: { window: 'content', payload: { tab: 'updates', companyId: company.id } } });
  });
  it('lists watches, articles, builds and overview crawls in the right groups', async () => {
    const mailbox = await WatchMailbox.create({ organizationId: org, emailAddress: 'me@example.org', refreshTokenSealed: 'x', status: 'connected' });
    const companyId = new Types.ObjectId(company.id);
    await ContentWatch.create({ organizationId: org, createdByUserId: new Types.ObjectId(), mailboxId: mailbox._id, companyId, name: 'Deals', description: 'd', scanLeaseUntil: new Date(Date.now() + 60_000) });
    await ContentWatch.create({ organizationId: org, createdByUserId: new Types.ObjectId(), mailboxId: mailbox._id, name: 'News', description: 'd', lastScanAt: new Date(), lastScanOk: true, lastScanStats: { fresh: 4, flagged: 2 } });
    await ContentWatch.create({ organizationId: org, createdByUserId: new Types.ObjectId(), mailboxId: mailbox._id, name: 'Paused', description: 'd', active: false });
    await ArticleDraft.create({ organizationId: org, companyId, createdByUserId: new Types.ObjectId(), topic: 'Weekly digest', kind: 'digest', status: 'running', progress: 'Outlining' });
    await ArticleDraft.create({ organizationId: org, companyId, createdByUserId: new Types.ObjectId(), topic: 'Finished', status: 'done' });
    await PropertyOverview.create({ organizationId: org, companyId, rootUrl: 'https://playbound.club', status: 'crawling', progress: '40 pages' });

    const items = await listActivity(viewer as never);
    const by = (id: string) => items.find((i) => i.title === id);
    expect(by('Deals')).toMatchObject({ kind: 'watch', group: 'working', status: 'Scanning', category: 'marketing', companyName: 'PlayBound' });
    expect(by('Deals')?.open).toMatchObject({ window: 'marketing', payload: { view: 'inboxes', watchId: by('Deals')!.id.replace('watch:', ''), companyId: company.id } });
    expect(by('News')).toMatchObject({ group: 'set', detail: expect.stringContaining('4 new, 2 flagged') });
    expect(by('Paused')).toBeUndefined();
    expect(by('Weekly digest')).toMatchObject({ kind: 'article', group: 'working', category: 'content', detail: 'Digest · Outlining' });
    expect(by('Finished')).toBeUndefined();
    expect(by('Add a sitemap')).toMatchObject({ kind: 'build', group: 'working', category: 'building', open: { window: 'building' } });
    expect(by('Fix footer')).toMatchObject({ group: 'you', status: 'Plan ready' });
    expect(by('Done thing')).toBeUndefined();
    expect(by('Company Overview · PlayBound')).toMatchObject({ kind: 'overview', group: 'working', detail: expect.stringContaining('40 pages') });
  });

  it('links a tracked overview directly to its canonical work result', async () => {
    const jobId = new Types.ObjectId();
    await PropertyOverview.create({ organizationId: org, companyId: new Types.ObjectId(company.id), rootUrl: 'https://playbound.club', status: 'crawling', jobId });
    expect((await listActivity(viewer)).find(i => i.kind === 'overview')?.open).toMatchObject({ window: 'company', payload: { section: 'work', jobId: String(jobId), companyId: company.id } });
  });

  it('drops an old overview failure once a newer crawl of the same company runs', async () => {
    const companyId = new Types.ObjectId(company.id);
    await PropertyOverview.create({ organizationId: org, companyId, rootUrl: 'https://playbound.club', status: 'failed', error: 'timeout' });
    expect((await listActivity(viewer as never)).filter((i) => i.kind === 'overview')).toMatchObject([{ group: 'failed' }]);
    await PropertyOverview.create({ organizationId: org, companyId, rootUrl: 'https://playbound.club', status: 'queued' });
    expect((await listActivity(viewer as never)).filter((i) => i.kind === 'overview')).toMatchObject([{ group: 'working', status: 'Starting' }]);
  });
});
