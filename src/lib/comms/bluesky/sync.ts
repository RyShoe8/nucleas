import { openSecret } from '@/lib/security/secretBox';
import 'server-only';
import { Types } from 'mongoose';
import { CommsConversation, CommsMessage, CommsPost, CommsSource, type CommsSourceDoc } from '@/lib/models/Comms';
import { readConnectionCredential } from '@/lib/integrations/connections';
import { BlueskyClient, BlueskyError, createSession } from './client';
import { authorOfUri, chatMessage, conversationKey, flattenThread, isInbound, otherMember, person, postFields, rootOfKey, type BskyPostView, type CommsPerson, type PostFields } from './parse';
import type { FetchLike } from '@/lib/utils/fetchLike';

/**
 * Keeps a Bluesky source's copy in Comms current: replies, mentions and quotes (from notifications), direct messages,
 * and our own posts with their numbers. Safe to call from the cron, a button, or right after connecting: a lock stops
 * two runs on one source from overlapping. Replies we made in the Bluesky app are picked up too, so Comms never adds
 * a second answer to something already answered there.
 */

export type SourceRow = CommsSourceDoc & { _id: Types.ObjectId };
const SYNC_LOCK_MS = 4 * 60_000;
const SESSION_MS = 45 * 60_000;
const MAX_NOTIFICATION_PAGES = 4;

const sessions = new Map<string, { client: BlueskyClient; expires: number }>();

export async function clientForSource(source: Pick<SourceRow, '_id' | 'organizationId' | 'connectionId'>, fetcher: FetchLike = fetch): Promise<BlueskyClient> {
  const key = String(source._id);
  const cached = sessions.get(key);
  if (cached && cached.expires > Date.now()) return cached.client;
  const direct = await CommsSource.findOne({ _id: source._id, organizationId: source.organizationId }).select('+credentialSealed').lean();
  const credential = direct?.credentialSealed
    ? openSecret(`comms-source:${source._id}`, direct.credentialSealed)
    : await readConnectionCredential(source.organizationId, source.connectionId);
  if (!credential) throw new BlueskyError('auth', 'The Bluesky connection is missing or disconnected. Reconnect it in Comms Setup.');
  const client = new BlueskyClient(await createSession(credential, fetcher), fetcher);
  sessions.set(key, { client, expires: Date.now() + SESSION_MS });
  return client;
}

export function forgetSession(sourceId: Types.ObjectId | string) {
  sessions.delete(String(sourceId));
}

export interface Incoming {
  key: string;
  kind: 'reply' | 'mention' | 'quote' | 'dm';
  direction: 'in' | 'out';
  externalId: string;
  contact: CommsPerson;
  postUri?: string;
  message: { cid?: string; url?: string; author: CommsPerson; text: string; embed?: PostFields['embed']; sentAt: Date; replyRoot?: { uri: string; cid: string }; replyParent?: { uri: string; cid: string }; sentByUserId?: Types.ObjectId; idempotencyKey?: string };
}

/**
 * Store one message and keep its conversation in step. A message already stored changes nothing, so a sync can run
 * any number of times. Every new message bumps the conversation's version, which is what stops a stale reply.
 */
export async function recordMessage(source: SourceRow, item: Incoming, conversationId?: Types.ObjectId): Promise<boolean> {
  const organizationId = source.organizationId;
  if (await CommsMessage.exists({ organizationId, sourceId: source._id, externalId: item.externalId })) return false;
  const at = item.message.sentAt;
  const inbound = item.direction === 'in';
  const set: Record<string, unknown> = inbound ? { preview: item.message.text.slice(0, 400), contact: item.contact } : {};
  const conversation = await CommsConversation.findOneAndUpdate(
    conversationId ? { _id: conversationId, organizationId } : { organizationId, sourceId: source._id, externalThreadId: item.key },
    {
      $setOnInsert: {
        organizationId,
        inboxId: source.inboxId,
        sourceId: source._id,
        companyId: source.companyId ?? null,
        channel: 'bluesky',
        kind: item.kind,
        externalThreadId: item.key,
        ...(item.postUri ? { postUri: item.postUri } : {}),
        ...(inbound ? {} : { contact: item.contact }),
      },
      $set: set,
      $max: { lastMessageAt: at, ...(inbound ? { lastInboundAt: at } : { lastOutboundAt: at }) },
      $inc: { version: 1 },
    },
    { upsert: !conversationId, new: true }
  ).lean<{ _id: Types.ObjectId; lastInboundAt?: Date; lastOutboundAt?: Date }>();
  if (!conversation) return false;
  try {
    await CommsMessage.create({ organizationId, conversationId: conversation._id, sourceId: source._id, direction: item.direction, externalId: item.externalId, ...item.message });
  } catch (error) {
    if ((error as { code?: number }).code === 11000) return false;
    throw error;
  }
  // Open while the newest word is theirs; answered once ours is newest (including replies made outside Nucleas).
  const theirsLast = (conversation.lastInboundAt?.getTime() ?? 0) > (conversation.lastOutboundAt?.getTime() ?? 0);
  await CommsConversation.updateOne({ _id: conversation._id }, { $set: { status: theirsLast ? 'open' : 'done' } });
  return true;
}

function fromPost(fields: PostFields, ownDid: string, kind: Incoming['kind'], record: { reply?: { root?: { uri?: string } } } | undefined): Incoming {
  const key = conversationKey(fields.uri, record, fields.author.id, ownDid);
  const root = rootOfKey(key);
  return {
    key,
    kind,
    direction: 'in',
    externalId: fields.uri,
    contact: fields.author,
    postUri: authorOfUri(root) === ownDid ? root : undefined,
    message: { cid: fields.cid, url: fields.url, author: fields.author, text: fields.text, embed: fields.embed, sentAt: fields.sentAt, replyRoot: fields.replyRoot, replyParent: fields.replyParent },
  };
}

async function syncNotifications(source: SourceRow, client: BlueskyClient): Promise<number> {
  const seen = source.notificationsSeenAt ? new Date(source.notificationsSeenAt).getTime() : 0;
  const fresh: { uri: string; reason: 'reply' | 'mention' | 'quote'; record?: Parameters<typeof conversationKey>[1]; at: number }[] = [];
  let newest = seen;
  let cursor: string | undefined;
  for (let page = 0; page < MAX_NOTIFICATION_PAGES; page++) {
    const res = await client.listNotifications(cursor);
    const list = res.notifications ?? [];
    let reachedSeen = false;
    for (const n of list) {
      const at = n.indexedAt ? new Date(n.indexedAt).getTime() : 0;
      if (at && at <= seen) { reachedSeen = true; continue; }
      newest = Math.max(newest, at);
      if (isInbound(n)) fresh.push({ uri: n.uri, reason: n.reason, record: n.record, at });
    }
    // The first sync takes one page; later ones read back until they meet what was already taken in.
    if (reachedSeen || !seen || !res.cursor || !list.length) break;
    cursor = res.cursor;
  }
  if (!fresh.length) {
    if (newest > seen) await CommsSource.updateOne({ _id: source._id }, { $set: { notificationsSeenAt: new Date(newest) } });
    return 0;
  }
  const views = new Map((await client.getPosts(fresh.map((f) => f.uri))).map((p) => [p.uri, p]));
  let added = 0;
  for (const f of fresh.sort((a, b) => a.at - b.at)) {
    const view = views.get(f.uri);
    if (!view) continue; // deleted or hidden since
    const fields = postFields(view);
    if (!fields || fields.author.id === client.session.did) continue;
    if (await recordMessage(source, fromPost(fields, client.session.did, f.reason, view.record))) added++;
  }
  await CommsSource.updateOne({ _id: source._id }, { $set: { notificationsSeenAt: new Date(newest) } });
  return added;
}

async function syncDirectMessages(source: SourceRow, client: BlueskyClient): Promise<number> {
  if (source.dmAccess === false) return 0;
  let convos;
  try {
    convos = (await client.listConvos()).convos ?? [];
  } catch (error) {
    if (error instanceof BlueskyError && error.kind === 'no_dm_access') {
      await CommsSource.updateOne({ _id: source._id }, { $set: { dmAccess: false } });
      return 0;
    }
    throw error;
  }
  if (source.dmAccess !== true) await CommsSource.updateOne({ _id: source._id }, { $set: { dmAccess: true } });
  const own = client.session.did;
  let added = 0;
  for (const convo of convos) {
    const last = convo.lastMessage ? chatMessage(convo.lastMessage) : null;
    if (!convo.id || !last) continue;
    const key = `convo:${convo.id}`;
    const existing = await CommsConversation.findOne({ organizationId: source.organizationId, sourceId: source._id, externalThreadId: key }).select('lastMessageAt').lean<{ lastMessageAt?: Date }>();
    if (existing?.lastMessageAt && last.sentAt.getTime() <= new Date(existing.lastMessageAt).getTime()) continue;
    const contact = otherMember(convo, own);
    const ownPerson = person({ did: own, handle: client.session.handle });
    const messages = ((await client.getMessages(convo.id)).messages ?? []).map(chatMessage).filter((m): m is NonNullable<typeof m> => Boolean(m));
    for (const m of messages.sort((a, b) => a.sentAt.getTime() - b.sentAt.getTime())) {
      const mine = m.senderDid === own;
      const ok = await recordMessage(source, {
        key,
        kind: 'dm',
        direction: mine ? 'out' : 'in',
        externalId: `chat:${m.id}`,
        contact,
        message: { author: mine ? ownPerson : contact, text: m.text, sentAt: m.sentAt },
      });
      if (ok) added++;
    }
  }
  return added;
}

async function syncOwnPosts(source: SourceRow, client: BlueskyClient): Promise<number> {
  const feed = (await client.getOwnPosts()).feed ?? [];
  const now = new Date();
  let n = 0;
  for (const item of feed) {
    if (item.reason || !item.post) continue; // reposts of other people's posts are not ours
    const fields = postFields(item.post);
    if (!fields || fields.author.id !== client.session.did) continue;
    await CommsPost.updateOne(
      { organizationId: source.organizationId, sourceId: source._id, uri: fields.uri },
      {
        $set: { inboxId: source.inboxId, channel: 'bluesky', cid: fields.cid, url: fields.url, text: fields.text, embed: fields.embed, publishedAt: fields.sentAt, stats: fields.stats, statsAt: now },
        $setOnInsert: { organizationId: source.organizationId, sourceId: source._id, uri: fields.uri },
      },
      { upsert: true }
    );
    n++;
  }
  return n;
}

/**
 * Bring a reply conversation fully up to date from its thread: messages the notifications missed, and our own
 * replies made in the Bluesky app (which count as answers). Called when someone opens the conversation.
 */
export async function refreshThread(source: SourceRow, conversation: { _id: Types.ObjectId; externalThreadId: string; kind: string; contact?: CommsPerson | null }, fetcher: FetchLike = fetch): Promise<number> {
  if (conversation.kind === 'dm') return 0;
  const client = await clientForSource(source, fetcher);
  const own = client.session.did;
  const root = rootOfKey(conversation.externalThreadId);
  const posts: BskyPostView[] = flattenThread((await client.getPostThread(root)).thread);
  const rootView = posts.find(p => p.uri === root);
  const context = rootView ? postFields(rootView) : null;
  if (context) {
    const now = new Date();
    await CommsConversation.updateOne({ _id: conversation._id, organizationId: source.organizationId, sourceId: source._id }, {
      $set: { contextPost: { uri: context.uri, url: context.url, text: context.text, author: context.author,
        embed: context.embed, publishedAt: context.sentAt, stats: context.stats, statsAt: now },
        ...(context.author.id === own ? { postUri: context.uri } : {}) },
    });
    if (context.author.id === own) await CommsPost.updateOne(
      { organizationId: source.organizationId, sourceId: source._id, uri: context.uri },
      { $set: { inboxId: source.inboxId, channel: 'bluesky', cid: context.cid, url: context.url, text: context.text,
        embed: context.embed, publishedAt: context.sentAt, stats: context.stats, statsAt: now } }, { upsert: true });
  }
  const known = new Set((await CommsMessage.find({ organizationId: source.organizationId, conversationId: conversation._id }).select('externalId').lean()).map((m) => m.externalId));
  let added = 0;
  // Thread order is parent before child, so a reply to a newly found message is matched in the same pass.
  for (const view of posts) {
    const fields = postFields(view);
    if (!fields || fields.uri === root) continue;
    const mine = fields.author.id === own;
    const belongs = mine ? Boolean(fields.replyParent && known.has(fields.replyParent.uri)) : conversationKey(fields.uri, view.record, fields.author.id, own) === conversation.externalThreadId;
    if (!belongs || known.has(fields.uri)) continue;
    const item = fromPost(fields, own, conversation.kind as Incoming['kind'], view.record);
    if (await recordMessage(source, { ...item, key: conversation.externalThreadId, direction: mine ? 'out' : 'in', contact: conversation.contact ?? item.contact }, conversation._id)) added++;
    known.add(fields.uri);
  }
  return added;
}

export type SourceSyncOutcome = { ok: true; added: number; posts: number } | { ok: false; error: string; needsReauth?: boolean };

export async function syncSource(sourceId: Types.ObjectId | string, fetcher: FetchLike = fetch): Promise<SourceSyncOutcome> {
  const id = new Types.ObjectId(String(sourceId));
  const now = new Date();
  const source = await CommsSource.findOneAndUpdate(
    { _id: id, channel: 'bluesky', $or: [{ syncingUntil: { $exists: false } }, { syncingUntil: null }, { syncingUntil: { $lt: now } }] },
    { $set: { syncingUntil: new Date(now.getTime() + SYNC_LOCK_MS) } },
    { new: true }
  ).lean<SourceRow>();
  if (!source) return { ok: false, error: 'A sync for this account is already running.' };
  try {
    const client = await clientForSource(source, fetcher);
    const s = client.session;
    if (s.did !== source.accountId || s.handle !== source.handle) await CommsSource.updateOne({ _id: id }, { $set: { accountId: s.did, handle: s.handle } });
    const fresh = { ...source, accountId: s.did, handle: s.handle };
    const added = (await syncNotifications(fresh, client)) + (await syncDirectMessages(fresh, client));
    const posts = await syncOwnPosts(fresh, client);
    await CommsSource.updateOne({ _id: id }, { $set: { lastSyncAt: new Date(), lastSyncOk: true, needsReauth: false }, $unset: { lastSyncError: '', syncingUntil: '' } });
    return { ok: true, added, posts };
  } catch (error) {
    const auth = error instanceof BlueskyError && error.kind === 'auth';
    if (auth) forgetSession(id);
    const message = error instanceof BlueskyError ? error.message : 'Bluesky sync failed.';
    await CommsSource.updateOne({ _id: id }, { $set: { lastSyncAt: new Date(), lastSyncOk: false, lastSyncError: message.slice(0, 300), ...(auth ? { needsReauth: true } : {}) }, $unset: { syncingUntil: '' } });
    return { ok: false, error: message, needsReauth: auth };
  }
}

/** For the cron: sources not synced recently, oldest first. */
export async function syncDueSources(options: { olderThanMs: number; limit: number }, fetcher: FetchLike = fetch): Promise<{ synced: number; failed: number }> {
  const due = new Date(Date.now() - options.olderThanMs);
  const sources = await CommsSource.find({ channel: 'bluesky', needsReauth: { $ne: true }, $or: [{ lastSyncAt: { $exists: false } }, { lastSyncAt: { $lt: due } }] })
    .sort({ lastSyncAt: 1 })
    .limit(options.limit)
    .select('_id')
    .lean();
  let synced = 0;
  let failed = 0;
  for (const s of sources) {
    const outcome = await syncSource(s._id, fetcher);
    if (outcome.ok) synced++;
    else failed++;
  }
  return { synced, failed };
}
