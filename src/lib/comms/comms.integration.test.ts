import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import mongoose, { Types } from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server-core';
import Client from '@/lib/models/Client';
import { IntegrationConnection, IntegrationSecret } from '@/lib/models/Integration';
import { CommsConversation, CommsInbox, CommsMessage, CommsPost, CommsSource } from '@/lib/models/Comms';
import { sealSecret } from '@/lib/security/secretBox';
import type { CompanyViewer } from '@/lib/companies/companyProfile';
import { addSource, changeInbox, createInbox, listInboxes, connectBlueskySource } from './inboxes';
import { getConversation, listQueue, replyToConversation } from './conversations';
import { syncSource, forgetSession } from './bluesky/sync';

let replica: MongoMemoryReplSet;
const orgId = new Types.ObjectId();
const employee = new Types.ObjectId();
const admin: CompanyViewer = { userId: String(new Types.ObjectId()), organizationId: orgId, employeeId: null, role: 'Administrator' };
const teammate: CompanyViewer = { userId: String(new Types.ObjectId()), organizationId: orgId, employeeId: String(employee), role: 'User' };
const stranger: CompanyViewer = { userId: String(new Types.ObjectId()), organizationId: orgId, employeeId: String(new Types.ObjectId()), role: 'User' };

const OWN = 'did:plc:ours';
const ourPost = `at://${OWN}/app.bsky.feed.post/root1`;
const alicePost = 'at://did:plc:alice/app.bsky.feed.post/a1';
const alice = { did: 'did:plc:alice', handle: 'alice.bsky.social', displayName: 'Alice' };

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/** A fake Bluesky: one of our posts, one reply from Alice under it, no DMs access. */
function fakeBluesky(posted: unknown[]) {
  return async (url: string, init?: RequestInit): Promise<Response> => {
    if (url.includes('createSession')) return json({ accessJwt: 'jwt', did: OWN, handle: 'us.bsky.social' });
    if (url.includes('listNotifications')) return json({ notifications: [{ uri: alicePost, cid: 'ca', author: alice, reason: 'reply', indexedAt: '2026-12-01T10:00:00Z', record: { text: 'Is it free?', reply: { root: { uri: ourPost, cid: 'cr' }, parent: { uri: ourPost, cid: 'cr' } } } }] });
    if (url.includes('getPosts')) return json({ posts: [{ uri: alicePost, cid: 'ca', author: alice, record: { text: 'Is it free?', createdAt: '2026-12-01T10:00:00Z', reply: { root: { uri: ourPost, cid: 'cr' }, parent: { uri: ourPost, cid: 'cr' } } } }] });
    if (url.includes('listConvos')) return json({ error: 'AuthMissing', message: 'Bad token method' }, 401);
    if (url.includes('getAuthorFeed')) return json({ feed: [{ post: { uri: ourPost, cid: 'cr', author: { did: OWN, handle: 'us.bsky.social' }, record: { text: 'We launched!', createdAt: '2026-11-30T10:00:00Z' }, embed: { $type: 'app.bsky.embed.images#view', images: [{ thumb: 'https://cdn.bsky.app/t.jpg', fullsize: 'https://cdn.bsky.app/f.jpg', alt: 'Banner' }] }, likeCount: 12, replyCount: 1 } }] });
    if (url.includes('getPostThread')) return json({ thread: { post: { uri: ourPost, cid: 'cr', author: { did: OWN, handle: 'us.bsky.social' }, record: { text: 'We launched!', createdAt: '2026-11-30T10:00:00Z' }, likeCount: 12 }, replies: [] } });
    if (url.includes('createRecord')) {
      posted.push(JSON.parse(String(init?.body)));
      await new Promise((r) => setTimeout(r, 50));
      return json({ uri: `at://${OWN}/app.bsky.feed.post/reply${posted.length}`, cid: `cx${posted.length}` });
    }
    if (url.includes('resolveHandle')) return json({}, 404);
    return json({}, 404);
  };
}

beforeAll(async () => {
  vi.stubEnv('NUCLEAS_SECRETS_KEY', 'comms-test-master-key');
  replica = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: 'wiredTiger', ip: '127.0.0.1' } });
  await mongoose.connect(replica.getUri('nucleas_comms_test'));
  await Promise.all([CommsSource.syncIndexes(), CommsConversation.syncIndexes(), CommsMessage.syncIndexes(), CommsPost.syncIndexes()]);
}, 120_000);

afterAll(async () => {
  vi.unstubAllEnvs();
  await mongoose.disconnect();
  await replica?.stop();
});

let companyId: string;
let connectionId: string;

beforeEach(async () => {
  await Promise.all([Client.deleteMany({}), IntegrationConnection.deleteMany({}), IntegrationSecret.deleteMany({}), CommsInbox.deleteMany({}), CommsSource.deleteMany({}), CommsConversation.deleteMany({}), CommsMessage.deleteMany({}), CommsPost.deleteMany({})]);
  const company = await Client.create({ organizationId: orgId, name: 'Playbound', color: '#111111', assignedToEmployeeIds: [employee] });
  companyId = String(company._id);
  const secret = await IntegrationSecret.create({ organizationId: orgId, provider: 'bluesky', sealed: sealSecret('integration:bluesky', 'us.bsky.social:abcd-efgh-ijkl-mnop') });
  const connection = await IntegrationConnection.create({ organizationId: orgId, companyId: company._id, provider: 'bluesky', scope: 'company', status: 'connected', source: 'manual', secretId: secret._id, accountLabel: 'us.bsky.social' });
  connectionId = String(connection._id);
});

describe('Comms inboxes', () => {
  it('offers team inboxes to authorized company teammates', async () => {

    const created = await createInbox(admin, { kind: 'team', name: 'Community', companyId });
    if (!created.ok) throw new Error(created.error);
    expect((await listInboxes(teammate)).available.map((a) => a.name)).toEqual(['Community']);
    expect((await listInboxes(stranger)).available).toEqual([]);
    expect(await changeInbox(stranger, created.id, { action: 'join' })).toMatchObject({ ok: false, status: 404 });
    expect(await changeInbox(teammate, created.id, { action: 'join' })).toEqual({ ok: true });
    const mine = await listInboxes(teammate);
    expect(mine.inboxes.map((i) => [i.name, i.myRole])).toEqual([['Community', 'member']]);
  });

  it('does not create private social inboxes and keeps legacy data private until its owner shares', async () => {
    expect(await createInbox(teammate, { kind: 'personal', name: 'Mine' })).toMatchObject({ ok: false });
    const legacy = await CommsInbox.create({ organizationId: orgId, kind: 'personal', name: 'Legacy', ownerUserId: teammate.userId, createdByUserId: teammate.userId });
    expect(await changeInbox(admin, String(legacy._id), { action: 'share' })).toMatchObject({ ok: false });
    expect(await addSource(teammate, String(legacy._id), connectionId)).toMatchObject({ ok: false });
    expect(await changeInbox(teammate, String(legacy._id), { action: 'share' })).toEqual({ ok: true });
    expect((await listInboxes(stranger)).available.map(i => i.name)).toContain('Legacy');
    expect(await addSource(teammate, String(legacy._id), connectionId)).toMatchObject({ ok: true });
  });

});

describe('Comms with Bluesky', () => {
  async function teamWithAccount() {
    const created = await createInbox(admin, { kind: 'team', name: 'Community', companyId });
    if (!created.ok) throw new Error(created.error);
    await changeInbox(teammate, created.id, { action: 'join' });
    const source = await addSource(admin, created.id, connectionId);
    if (!source.ok) throw new Error(source.error);
    return source.id;
  }

  it('dismisses only for one viewer, preserves the feed, and returns on a new message', async () => {
    const sourceId = await teamWithAccount();
    await syncSource(sourceId, fakeBluesky([]));
    const row = await CommsConversation.findOne({sourceId});
    if (!row) throw new Error('Missing conversation');
    await CommsConversation.updateOne({_id: row._id}, {$set: {kind: 'dm', assigneeUserId: null, [`needsDismissed.${admin.userId}`]: row.lastMessageAt}});
    expect(await listQueue(admin, {needs: true})).toHaveLength(0);
    expect((await listInboxes(admin)).needsYou).toBe(0);
    expect(await listQueue(teammate, {needs: true})).toHaveLength(1);
    expect(await listQueue(admin, {status: 'all'})).toHaveLength(1);
    await CommsConversation.updateOne({_id: row._id}, {$set: {lastMessageAt: new Date(row.lastMessageAt.getTime() + 1000)}});
    expect(await listQueue(admin, {needs: true})).toHaveLength(1);
    expect((await listInboxes(admin)).needsYou).toBe(1);
  });

  it('takes in replies and our posts, and is safe to run twice', async () => {
    const posted: unknown[] = [];
    const sourceId = await teamWithAccount();
    expect(await syncSource(sourceId, fakeBluesky(posted))).toMatchObject({ ok: true, added: 1, posts: 1 });
    expect(await syncSource(sourceId, fakeBluesky(posted))).toMatchObject({ ok: true, added: 0 });
    const queue = await listQueue(teammate);
    expect(queue).toHaveLength(1);
    expect(queue[0]).toMatchObject({ kind: 'reply', preview: 'Is it free?', unread: true, postUri: ourPost });
    expect((await CommsSource.findById(sourceId).lean())?.dmAccess).toBe(false);
    expect(await listQueue(stranger)).toEqual([]);
  });

  it('recovers the original post outside the cached feed even without new replies', async () => {
    const sourceId = await teamWithAccount();
    const fetcher = fakeBluesky([]);
    await syncSource(sourceId, fetcher);
    await CommsPost.deleteMany({});
    const [item] = await listQueue(teammate);
    const result = await getConversation(teammate, item.id, { refresh: true, fetcher });
    expect(result).toMatchObject({ ok: true, detail: { post: { text: 'We launched!', account: 'us.bsky.social', stats: { likes: 12 } } } });
    expect(await CommsPost.countDocuments({})).toBe(1);
    forgetSession(sourceId);
    const offline = await getConversation(teammate, item.id, { refresh: true, fetcher: async () => { throw new Error('offline'); } });
    expect(offline).toMatchObject({ ok: true, detail: { post: { text: 'We launched!' } } });
    const deniedFetcher = vi.fn(fetcher);
    expect(await getConversation(stranger, item.id, { refresh: true, fetcher: deniedFetcher })).toMatchObject({ ok: false, status: 404 });
    expect(deniedFetcher).not.toHaveBeenCalled();
  });

  it('shows an external original post without adding it to our published posts', async () => {
    const sourceId = await teamWithAccount();
    const fetcher = fakeBluesky([]);
    await syncSource(sourceId, fetcher);
    const [item] = await listQueue(teammate);
    const saved = await CommsConversation.findById(item.id).lean();
    await CommsConversation.updateOne({ _id: item.id }, { $set: { externalThreadId: saved!.externalThreadId.replace(ourPost, alicePost) }, $unset: { postUri: '' } });
    const externalFetcher = async (url: string, init?: RequestInit) => url.includes('getPostThread')
      ? json({ thread: { post: { uri: alicePost, cid: 'ca', author: alice, record: { text: 'An external discussion', createdAt: '2026-12-01T10:00:00Z' } }, replies: [] } })
      : fetcher(url, init);
    forgetSession(sourceId);
    const result = await getConversation(teammate, item.id, { refresh: true, fetcher: externalFetcher });
    expect(result).toMatchObject({ ok: true, detail: { post: { text: 'An external discussion', account: 'alice.bsky.social' } } });
    expect(await CommsPost.exists({ uri: alicePost })).toBeNull();
  });

  it('posts exactly one reply when two people send at once', async () => {
    const posted: unknown[] = [];
    const fetcher = fakeBluesky(posted);
    const sourceId = await teamWithAccount();
    await syncSource(sourceId, fetcher);
    const [item] = await listQueue(teammate);
    const opened = await getConversation(teammate, item.id);
    if (!opened.ok) throw new Error(opened.error);
    expect(opened.detail.post?.embed?.images?.[0].alt).toBe('Banner');
    const version = opened.detail.version;
    await changeInbox(admin, (await CommsInbox.findOne({}).lean())!._id.toString(), { action: 'join' });
    const [a, b] = await Promise.all([
      replyToConversation(teammate, item.id, { text: 'Yes, free to play!', version, idempotencyKey: 'key-aaaaaaaaaaaaaaaa' }, fetcher),
      replyToConversation(admin, item.id, { text: 'It is free.', version, idempotencyKey: 'key-bbbbbbbbbbbbbbbb' }, fetcher),
    ]);
    expect([a.ok, b.ok].filter(Boolean)).toHaveLength(1);
    expect(posted).toHaveLength(1);
    const loser = a.ok ? b : a;
    expect(loser).toMatchObject({ ok: false, status: 409 });
    // The same key again is a no-op, not a second post.
    const winnerKey = a.ok ? 'key-aaaaaaaaaaaaaaaa' : 'key-bbbbbbbbbbbbbbbb';
    expect(await replyToConversation(teammate, item.id, { text: 'again', version, idempotencyKey: winnerKey }, fetcher)).toEqual({ ok: true, duplicate: true });
    expect(posted).toHaveLength(1);
    const after = await CommsConversation.findById(item.id).lean();
    expect(after?.status).toBe('done');
    expect(after?.sendLock?.until ?? null).toBeNull();
    expect((posted[0] as { record: { reply: { parent: { uri: string } } } }).record.reply.parent.uri).toBe(alicePost);
  });
});


describe('direct shared social connections', () => {
  it('lets a regular employee connect a shared account and teammates join it', async () => {
    const inbox = await createInbox(teammate, { kind: 'team', name: 'Team social', companyId });
    if (!inbox.ok) throw Error('Fixture inbox missing');
    const fetcher = vi.fn(fakeBluesky([]));
    const result = await connectBlueskySource(teammate, inbox.id, { handle: 'me.bsky.social', appPassword: 'test-app-password' }, fetcher);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect((await listInboxes(teammate)).inboxes.find(i => i.id === inbox.id)?.sources).toHaveLength(1);
    expect((await listInboxes(admin)).inboxes.some(i => i.id === inbox.id)).toBe(false);
    expect((await listInboxes(stranger)).inboxes.some(i => i.id === inbox.id)).toBe(false);
    expect(JSON.stringify(await listInboxes(teammate))).not.toContain('test-app-password');
    expect(await CommsSource.findById(result.id).lean()).not.toHaveProperty('credentialSealed');
    const stored = await CommsSource.findById(result.id).select('+credentialSealed').lean();
    expect(stored?.credentialSealed).toBeTruthy();
    expect(stored?.credentialSealed).not.toContain('test-app-password');
    expect(await connectBlueskySource(teammate, inbox.id, { handle: 'me.bsky.social', appPassword: 'new-test-password' }, fetcher)).toEqual(result);
    expect(await CommsSource.countDocuments({ inboxId: inbox.id })).toBe(1);
    fetcher.mockClear();
    expect(await connectBlueskySource(stranger, inbox.id, { handle: 'me.bsky.social', appPassword: 'test-app-password' }, fetcher)).toMatchObject({ ok: false, status: 403 });
    expect(fetcher).not.toHaveBeenCalled();
    const synced = await syncSource(result.id, fakeBluesky([]));
    expect(synced.ok).toBe(true);
    const conversation = await CommsConversation.findOne({ inboxId: inbox.id }).lean();
    expect(conversation).toBeTruthy();
    expect(await getConversation(stranger, String(conversation!._id))).toMatchObject({ ok: false });
    expect((await listInboxes(admin)).available.map(i => i.id)).toContain(inbox.id);
    await changeInbox(admin, inbox.id, { action: 'join' });
    expect(await getConversation(admin, String(conversation!._id))).toMatchObject({ ok: true });
  });
});
