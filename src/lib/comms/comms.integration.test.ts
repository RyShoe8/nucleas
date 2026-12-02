import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import mongoose, { Types } from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server-core';
import Client from '@/lib/models/Client';
import { IntegrationConnection, IntegrationSecret } from '@/lib/models/Integration';
import { CommsConversation, CommsInbox, CommsMessage, CommsPost, CommsSource } from '@/lib/models/Comms';
import { sealSecret } from '@/lib/security/secretBox';
import type { CompanyViewer } from '@/lib/companies/companyProfile';
import { addSource, changeInbox, createInbox, listInboxes } from './inboxes';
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
  it('lets only administrators create Team inboxes, which teammates then add themselves', async () => {
    expect(await createInbox(teammate, { kind: 'team', name: 'Community', companyId })).toMatchObject({ ok: false, status: 403 });
    const created = await createInbox(admin, { kind: 'team', name: 'Community', companyId });
    if (!created.ok) throw new Error(created.error);
    expect((await listInboxes(teammate)).available.map((a) => a.name)).toEqual(['Community']);
    expect((await listInboxes(stranger)).available).toEqual([]);
    expect(await changeInbox(stranger, created.id, { action: 'join' })).toMatchObject({ ok: false, status: 404 });
    expect(await changeInbox(teammate, created.id, { action: 'join' })).toEqual({ ok: true });
    const mine = await listInboxes(teammate);
    expect(mine.inboxes.map((i) => [i.name, i.myRole])).toEqual([['Community', 'member']]);
  });

  it('keeps a Personal inbox and its accounts to its owner', async () => {
    const created = await createInbox(admin, { kind: 'personal', name: 'Mine' });
    if (!created.ok) throw new Error(created.error);
    expect(await addSource(admin, created.id, connectionId)).toMatchObject({ ok: true });
    const other = await createInbox(admin, { kind: 'personal', name: 'Another' });
    if (!other.ok) throw new Error(other.error);
    expect(await addSource(admin, other.id, connectionId)).toMatchObject({ ok: false, status: 409 });
    expect((await listInboxes(teammate)).inboxes).toEqual([]);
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
