import 'server-only';
import { Types } from 'mongoose';
import { CommsConversation, CommsInbox, CommsMessage, CommsPost, CommsReadState, CommsSource, type CommsConversationDoc, type CommsMessageDoc, type CommsPostDoc } from '@/lib/models/Comms';
import User from '@/lib/models/User';
import type { CompanyViewer } from '@/lib/companies/companyProfile';
import { blueskyFacets, blueskyMentions } from '@/lib/publishing/publishers';
import { canWorkIn, inboxRole } from './access';
import { CLAIM_MS, SEND_LOCK_MS, guardDecision, liveClaim, validIdempotencyKey } from './guard';
import { needsYouMatch, workingInboxes, type InboxRow, type Result } from './inboxes';
import { BlueskyError, type FetchLike } from './bluesky/client';
import { clientForSource, forgetSession, recordMessage, refreshThread, type SourceRow } from './bluesky/sync';
import { person, type CommsEmbed, type CommsPerson } from './bluesky/parse';

/**
 * The Comms queue and what people do with an item: read it, claim it, assign it, mark it done, and reply through the
 * send guard. Every call checks inbox access first; nothing outside the viewer's own inboxes is ever returned.
 */

type ConversationRow = CommsConversationDoc & { _id: Types.ObjectId };
type MessageRow = CommsMessageDoc & { _id: Types.ObjectId };
type PostRow = CommsPostDoc & { _id: Types.ObjectId };

export interface QueueItem {
  id: string;
  inboxId: string;
  inboxName: string;
  channel: string;
  kind: string;
  account: string;
  companyId: string | null;
  contact: CommsPerson;
  preview: string;
  lastMessageAt: string;
  status: 'open' | 'done';
  unread: boolean;
  assignee: { userId: string; name: string } | null;
  replying: { userId: string; name: string } | null;
  postUri: string | null;
}

export interface MessageView {
  id: string;
  direction: 'in' | 'out';
  author: CommsPerson;
  text: string;
  embed: CommsEmbed | null;
  url: string;
  sentAt: string;
  sentBy: string | null;
}

export interface PostView {
  id: string;
  channel: string;
  account: string;
  url: string;
  text: string;
  embed: CommsEmbed | null;
  publishedAt: string;
  stats: { likes: number; reposts: number; replies: number; quotes: number };
  statsAt: string | null;
  open: number;
  unread: number;
}

const iso = (d: Date | string | null | undefined) => (d ? new Date(d).toISOString() : '');
const oid = (id: string) => (Types.ObjectId.isValid(id) ? new Types.ObjectId(id) : null);
const accessViewer = (v: CompanyViewer) => ({ userId: v.userId, role: v.role });
const NOT_FOUND = { ok: false as const, status: 404 as const, error: 'Conversation not found.' };

async function userNames(ids: unknown[]): Promise<Map<string, string>> {
  const unique = [...new Set(ids.filter(Boolean).map(String))].filter((id) => Types.ObjectId.isValid(id));
  if (!unique.length) return new Map();
  const users = await User.find({ _id: { $in: unique.map((id) => new Types.ObjectId(id)) } }).select('name email').lean<{ _id: Types.ObjectId; name?: string; email?: string }[]>();
  return new Map(users.map((u) => [String(u._id), u.name || u.email || 'Someone']));
}

async function readStates(viewer: CompanyViewer, ids: Types.ObjectId[]): Promise<Map<string, number>> {
  const rows = await CommsReadState.find({ organizationId: viewer.organizationId, userId: new Types.ObjectId(viewer.userId), conversationId: { $in: ids } }).lean();
  return new Map(rows.map((r) => [String(r.conversationId), new Date(r.readAt).getTime()]));
}

const unreadFor = (c: Pick<ConversationRow, 'lastInboundAt'>, readAt: number | undefined) => Boolean(c.lastInboundAt && new Date(c.lastInboundAt).getTime() > (readAt ?? 0));

export interface QueueFilter {
  inboxId?: string;
  /** Only these connected accounts. */
  sourceIds?: string[];
  /** Needs You: open items assigned to the viewer, and open direct messages nobody has taken. */
  needs?: boolean;
  /** Text search over the preview and the other person's name and handle. */
  q?: string;
  /** 'all' (the feed) shows answered items too. */
  status?: 'open' | 'done' | 'all';
  assigned?: 'me' | 'unassigned';
  companyId?: string;
  kind?: 'dm' | 'public';
  postUri?: string;
  before?: string;
  limit?: number;
}

/** The unified queue across the viewer's inboxes: newest first, filtered by inbox, company, kind and assignment. */
export async function listQueue(viewer: CompanyViewer, filter: QueueFilter = {}): Promise<QueueItem[]> {
  const inboxes = await workingInboxes(viewer);
  const allowed = filter.inboxId ? inboxes.filter((i) => String(i._id) === filter.inboxId) : inboxes;
  if (!allowed.length) return [];
  const query: Record<string, unknown> = { organizationId: viewer.organizationId, inboxId: { $in: allowed.map((i) => i._id) } };
  const and: Record<string, unknown>[] = [];
  if (filter.status !== 'all') query.status = filter.status ?? 'open';
  if (filter.needs) and.push(needsYouMatch(viewer.userId));
  const sourceIds = (filter.sourceIds ?? []).map(oid).filter((id): id is Types.ObjectId => Boolean(id));
  if (filter.sourceIds?.length) query.sourceId = { $in: sourceIds };
  const q = filter.q?.trim().slice(0, 100);
  if (q) {
    const pattern = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    and.push({ $or: [{ preview: pattern }, { 'contact.handle': pattern }, { 'contact.displayName': pattern }] });
  }
  if (and.length) query.$and = and;
  if (filter.assigned === 'me') query.assigneeUserId = new Types.ObjectId(viewer.userId);
  if (filter.assigned === 'unassigned') query.assigneeUserId = null;
  if (filter.companyId && oid(filter.companyId)) query.companyId = oid(filter.companyId);
  if (filter.kind === 'dm') query.kind = 'dm';
  if (filter.kind === 'public') query.kind = { $ne: 'dm' };
  if (filter.postUri) query.postUri = filter.postUri;
  if (filter.before && !Number.isNaN(Date.parse(filter.before))) query.lastMessageAt = { $lt: new Date(filter.before) };
  const rows = await CommsConversation.find(query).sort({ lastMessageAt: -1 }).limit(Math.min(Math.max(filter.limit ?? 50, 1), 100)).lean<ConversationRow[]>();
  return queueItems(viewer, rows, inboxes);
}

async function queueItems(viewer: CompanyViewer, rows: ConversationRow[], inboxes: InboxRow[]): Promise<QueueItem[]> {
  const now = new Date();
  const [reads, names, sources] = await Promise.all([
    readStates(viewer, rows.map((r) => r._id)),
    userNames(rows.flatMap((r) => [r.assigneeUserId, liveClaim(r, now)])),
    CommsSource.find({ _id: { $in: [...new Set(rows.map((r) => String(r.sourceId)))].map((id) => new Types.ObjectId(id)) } }).select('handle').lean<{ _id: Types.ObjectId; handle?: string }[]>(),
  ]);
  const inboxName = new Map(inboxes.map((i) => [String(i._id), i.name]));
  const handle = new Map(sources.map((s) => [String(s._id), s.handle ?? '']));
  return rows.map((r) => {
    const claimer = liveClaim(r, now);
    return {
      id: String(r._id),
      inboxId: String(r.inboxId),
      inboxName: inboxName.get(String(r.inboxId)) ?? '',
      channel: r.channel,
      kind: r.kind,
      account: handle.get(String(r.sourceId)) ?? '',
      companyId: r.companyId ? String(r.companyId) : null,
      contact: { id: r.contact?.id ?? '', handle: r.contact?.handle ?? '', displayName: r.contact?.displayName ?? '', avatar: r.contact?.avatar ?? '' },
      preview: r.preview ?? '',
      lastMessageAt: iso(r.lastMessageAt),
      status: r.status,
      unread: unreadFor(r, reads.get(String(r._id))),
      assignee: r.assigneeUserId ? { userId: String(r.assigneeUserId), name: names.get(String(r.assigneeUserId)) ?? 'Someone' } : null,
      replying: claimer ? { userId: claimer, name: names.get(claimer) ?? 'Someone' } : null,
      postUri: r.postUri ?? null,
    };
  });
}

async function loadForViewer(viewer: CompanyViewer, conversationId: string): Promise<{ conversation: ConversationRow; inbox: InboxRow } | null> {
  const id = oid(conversationId);
  if (!id) return null;
  const conversation = await CommsConversation.findOne({ _id: id, organizationId: viewer.organizationId }).lean<ConversationRow>();
  if (!conversation) return null;
  const inbox = await CommsInbox.findOne({ _id: conversation.inboxId, organizationId: viewer.organizationId }).lean<InboxRow>();
  if (!inbox || !canWorkIn(inbox, accessViewer(viewer))) return null;
  return { conversation, inbox };
}

function messageView(m: MessageRow, names: Map<string, string>): MessageView {
  return {
    id: String(m._id),
    direction: m.direction,
    author: { id: m.author?.id ?? '', handle: m.author?.handle ?? '', displayName: m.author?.displayName ?? '', avatar: m.author?.avatar ?? '' },
    text: m.text ?? '',
    embed: (m.embed as CommsEmbed | undefined) ?? null,
    url: m.url ?? '',
    sentAt: iso(m.sentAt),
    sentBy: m.sentByUserId ? names.get(String(m.sentByUserId)) ?? 'Someone' : null,
  };
}

function postView(p: PostRow, account: string, counts?: { open: number; unread: number }): PostView {
  return {
    id: String(p._id),
    channel: p.channel,
    account,
    url: p.url ?? '',
    text: p.text ?? '',
    embed: (p.embed as CommsEmbed | undefined) ?? null,
    publishedAt: iso(p.publishedAt),
    stats: { likes: p.stats?.likes ?? 0, reposts: p.stats?.reposts ?? 0, replies: p.stats?.replies ?? 0, quotes: p.stats?.quotes ?? 0 },
    statsAt: p.statsAt ? iso(p.statsAt) : null,
    open: counts?.open ?? 0,
    unread: counts?.unread ?? 0,
  };
}

export interface ConversationDetail {
  item: QueueItem;
  version: number;
  messages: MessageView[];
  post: PostView | null;
  otherConversations: QueueItem[];
  members: { userId: string; name: string }[];
  canReply: boolean;
  replyLimit: number;
}

/** One conversation with its messages, the full post it is under, and this person's other conversations. Marks it read. */
export async function getConversation(viewer: CompanyViewer, conversationId: string, options: { refresh?: boolean; fetcher?: FetchLike } = {}): Promise<Result<{ detail: ConversationDetail }>> {
  let found = await loadForViewer(viewer, conversationId);
  if (!found) return NOT_FOUND;
  const source = await CommsSource.findOne({ _id: found.conversation.sourceId, organizationId: viewer.organizationId }).lean<SourceRow>();
  if (options.refresh && source && !source.needsReauth) {
    // Best effort: a Bluesky hiccup still shows what we have.
    await refreshThread(source, found.conversation, options.fetcher).catch(() => 0);
    found = (await loadForViewer(viewer, conversationId)) ?? found;
  }
  const { conversation, inbox } = found;
  const inboxes = await workingInboxes(viewer);
  const [messages, post, others] = await Promise.all([
    CommsMessage.find({ organizationId: viewer.organizationId, conversationId: conversation._id }).sort({ sentAt: 1 }).limit(200).lean<MessageRow[]>(),
    conversation.postUri ? CommsPost.findOne({ organizationId: viewer.organizationId, sourceId: conversation.sourceId, uri: conversation.postUri }).lean<PostRow>() : null,
    conversation.contact?.id
      ? CommsConversation.find({ organizationId: viewer.organizationId, inboxId: { $in: inboxes.map((i) => i._id) }, 'contact.id': conversation.contact.id, _id: { $ne: conversation._id } }).sort({ lastMessageAt: -1 }).limit(5).lean<ConversationRow[]>()
      : [],
  ]);
  const names = await userNames([...messages.map((m) => m.sentByUserId), ...(inbox.members ?? []).map((m) => m.userId), inbox.ownerUserId]);
  const [item] = await queueItems(viewer, [conversation], inboxes);
  await CommsReadState.updateOne(
    { organizationId: viewer.organizationId, userId: new Types.ObjectId(viewer.userId), conversationId: conversation._id },
    { $set: { readAt: new Date() } },
    { upsert: true }
  );
  const memberIds = inbox.kind === 'personal' ? [String(inbox.ownerUserId)] : (inbox.members ?? []).map((m) => String(m.userId));
  return {
    ok: true,
    detail: {
      item: { ...item, unread: false },
      version: conversation.version ?? 0,
      messages: messages.map((m) => messageView(m, names)),
      post: conversation.contextPost ? {
        id: conversation.contextPost.uri, channel: conversation.channel,
        account: conversation.contextPost.author?.handle ?? '', url: conversation.contextPost.url ?? '',
        text: conversation.contextPost.text ?? '', embed: (conversation.contextPost.embed as CommsEmbed | undefined) ?? null,
        publishedAt: iso(conversation.contextPost.publishedAt),
        stats: { likes: conversation.contextPost.stats?.likes ?? 0, reposts: conversation.contextPost.stats?.reposts ?? 0,
          replies: conversation.contextPost.stats?.replies ?? 0, quotes: conversation.contextPost.stats?.quotes ?? 0 },
        statsAt: conversation.contextPost.statsAt ? iso(conversation.contextPost.statsAt) : null, open: 0, unread: 0,
      } : post ? postView(post, source?.handle ?? '') : null,
      otherConversations: await queueItems(viewer, others, inboxes),
      members: memberIds.map((id) => ({ userId: id, name: names.get(id) ?? 'Someone' })),
      canReply: Boolean(source && !source.needsReauth && (conversation.kind !== 'dm' || source.dmAccess !== false)),
      replyLimit: conversation.kind === 'dm' ? 1000 : 300,
    },
  };
}

export type ConversationAction =
  | { action: 'claim'; force?: boolean }
  | { action: 'release' }
  | { action: 'assign'; userId: string | null }
  | { action: 'done' }
  | { action: 'reopen' };

export async function actOnConversation(viewer: CompanyViewer, conversationId: string, input: ConversationAction): Promise<Result<{ replying?: string | null }>> {
  const found = await loadForViewer(viewer, conversationId);
  if (!found) return NOT_FOUND;
  const { conversation, inbox } = found;
  const me = new Types.ObjectId(viewer.userId);
  const now = new Date();
  switch (input.action) {
    case 'claim': {
      // Keep (or take over, with force) the "replying" mark; refreshed while the person types.
      const claimer = liveClaim(conversation, now);
      if (claimer && claimer !== viewer.userId && !input.force) {
        const names = await userNames([claimer]);
        return { ok: false, status: 409, error: `${names.get(claimer) ?? 'Someone'} is replying to this right now.` };
      }
      await CommsConversation.updateOne({ _id: conversation._id }, { $set: { claim: { userId: me, until: new Date(now.getTime() + CLAIM_MS) } } });
      return { ok: true, replying: viewer.userId };
    }
    case 'release':
      await CommsConversation.updateOne({ _id: conversation._id, 'claim.userId': me }, { $unset: { claim: '' } });
      return { ok: true, replying: null };
    case 'assign': {
      if (input.userId === null) {
        await CommsConversation.updateOne({ _id: conversation._id }, { $set: { assigneeUserId: null } });
        return { ok: true };
      }
      if (!Types.ObjectId.isValid(input.userId) || !inboxRole(inbox, { userId: input.userId, role: 'User' })) return { ok: false, status: 400, error: 'Assign it to someone in this inbox.' };
      await CommsConversation.updateOne({ _id: conversation._id }, { $set: { assigneeUserId: new Types.ObjectId(input.userId) } });
      return { ok: true };
    }
    case 'done':
      await CommsConversation.updateOne({ _id: conversation._id }, { $set: { status: 'done' }, $unset: { claim: '' } });
      return { ok: true };
    case 'reopen':
      await CommsConversation.updateOne({ _id: conversation._id }, { $set: { status: 'open' } });
      return { ok: true };
  }
}

export interface ReplyInput { text?: unknown; version?: unknown; idempotencyKey?: unknown; force?: unknown }
export type ReplyResult =
  | { ok: true; duplicate?: boolean }
  | { ok: false; status: 400 | 404 | 409 | 502; error: string; conflict?: 'changed' | 'claimed' | 'sending' };

/**
 * Reply through the send guard. The conversation is locked for the seconds the platform call takes, and only if it is
 * still at the version the writer saw (unless they confirmed with force); the same idempotency key never posts twice.
 */
export async function replyToConversation(viewer: CompanyViewer, conversationId: string, input: ReplyInput, fetcher: FetchLike = fetch): Promise<ReplyResult> {
  const text = typeof input.text === 'string' ? input.text.trim() : '';
  if (!text) return { ok: false, status: 400, error: 'Write a reply first.' };
  if (!validIdempotencyKey(input.idempotencyKey)) return { ok: false, status: 400, error: 'This reply is missing its send key. Reload and try again.' };
  const key = input.idempotencyKey;
  const version = typeof input.version === 'number' ? input.version : Number.NaN;
  const force = input.force === true;
  const found = await loadForViewer(viewer, conversationId);
  if (!found) return NOT_FOUND;
  const { conversation } = found;
  const limit = conversation.kind === 'dm' ? 1000 : 300;
  if ([...text].length > limit) return { ok: false, status: 400, error: `Bluesky allows ${limit} characters here. This reply has ${[...text].length}.` };

  if (await CommsMessage.exists({ organizationId: viewer.organizationId, idempotencyKey: key })) return { ok: true, duplicate: true };

  const now = new Date();
  const decision = guardDecision(conversation, { userId: viewer.userId, version, force }, now);
  if (!decision.ok) {
    const names = decision.claimedBy ? await userNames([decision.claimedBy]) : new Map<string, string>();
    const error = decision.reason === 'claimed' ? `${names.get(decision.claimedBy!) ?? 'Someone'} is replying to this right now. Send anyway?` : decision.message;
    return { ok: false, status: 409, error, conflict: decision.reason };
  }
  // The same check, atomically: nothing new since we looked, and no send in flight.
  const locked = await CommsConversation.findOneAndUpdate(
    { _id: conversation._id, version: conversation.version, $or: [{ 'sendLock.until': { $exists: false } }, { 'sendLock.until': null }, { 'sendLock.until': { $lt: now } }] },
    { $set: { sendLock: { key, until: new Date(now.getTime() + SEND_LOCK_MS) } } },
    { new: true }
  ).lean<ConversationRow>();
  if (!locked) return { ok: false, status: 409, error: 'Something changed in this conversation a moment ago. Review it before sending.', conflict: 'changed' };

  const source = await CommsSource.findOne({ _id: conversation.sourceId, organizationId: viewer.organizationId }).lean<SourceRow>();
  const unlock = () => CommsConversation.updateOne({ _id: conversation._id, 'sendLock.key': key }, { $unset: { sendLock: '' } });
  if (!source) {
    await unlock();
    return NOT_FOUND;
  }
  try {
    const client = await clientForSource(source, fetcher);
    const me = person({ did: client.session.did, handle: client.session.handle });
    const sentByUserId = new Types.ObjectId(viewer.userId);
    if (conversation.kind === 'dm') {
      const convoId = conversation.externalThreadId.replace(/^convo:/, '');
      const sent = await client.sendMessage(convoId, text);
      await recordMessage(source, { key: conversation.externalThreadId, kind: 'dm', direction: 'out', externalId: `chat:${sent.id ?? key}`, contact: conversation.contact as CommsPerson, message: { author: me, text, sentAt: sent.sentAt ? new Date(sent.sentAt) : new Date(), sentByUserId, idempotencyKey: key } }, conversation._id);
    } else {
      const target = await CommsMessage.findOne({ organizationId: viewer.organizationId, conversationId: conversation._id, direction: 'in', cid: { $exists: true, $ne: '' } }).sort({ sentAt: -1 }).lean<MessageRow>();
      if (!target?.cid) throw new BlueskyError('rejected', 'There is no post to reply to in this conversation.');
      const parent = { uri: target.externalId, cid: target.cid };
      const root = target.replyRoot?.uri && target.replyRoot?.cid ? { uri: target.replyRoot.uri, cid: target.replyRoot.cid } : parent;
      const mentions = await blueskyMentions(text, fetcher);
      const created = await client.reply(text, root, parent, [...blueskyFacets(text), ...mentions.facets]);
      await recordMessage(
        source,
        { key: conversation.externalThreadId, kind: conversation.kind, direction: 'out', externalId: created.uri, contact: conversation.contact as CommsPerson, message: { cid: created.cid, url: `https://bsky.app/profile/${encodeURIComponent(me.handle || me.id)}/post/${created.uri.split('/').pop()}`, author: me, text, sentAt: new Date(), replyRoot: root, replyParent: parent, sentByUserId, idempotencyKey: key } },
        conversation._id
      );
    }
    await CommsConversation.updateOne({ _id: conversation._id }, { $unset: { sendLock: '', claim: '' } });
    return { ok: true };
  } catch (error) {
    await unlock();
    if (error instanceof BlueskyError) {
      if (error.kind === 'auth') {
        forgetSession(source._id);
        await CommsSource.updateOne({ _id: source._id }, { $set: { needsReauth: true, lastSyncError: error.message.slice(0, 300) } });
      }
      return { ok: false, status: error.kind === 'rejected' ? 400 : 502, error: error.message };
    }
    throw error;
  }
}

/** Our published posts across the viewer's inboxes, newest first, with open and unread comment counts. */
export async function listPosts(viewer: CompanyViewer, filter: { inboxId?: string; before?: string } = {}): Promise<PostView[]> {
  const inboxes = await workingInboxes(viewer);
  const allowed = filter.inboxId ? inboxes.filter((i) => String(i._id) === filter.inboxId) : inboxes;
  if (!allowed.length) return [];
  const query: Record<string, unknown> = { organizationId: viewer.organizationId, inboxId: { $in: allowed.map((i) => i._id) } };
  if (filter.before && !Number.isNaN(Date.parse(filter.before))) query.publishedAt = { $lt: new Date(filter.before) };
  const posts = await CommsPost.find(query).sort({ publishedAt: -1 }).limit(30).lean<PostRow[]>();
  const conversations = await CommsConversation.find({ organizationId: viewer.organizationId, inboxId: { $in: allowed.map((i) => i._id) }, postUri: { $in: posts.map((p) => p.uri) } })
    .select('postUri status lastInboundAt')
    .lean<ConversationRow[]>();
  const reads = await readStates(viewer, conversations.map((c) => c._id));
  const sources = await CommsSource.find({ _id: { $in: posts.map((p) => p.sourceId) } }).select('handle').lean<{ _id: Types.ObjectId; handle?: string }[]>();
  const handle = new Map(sources.map((s) => [String(s._id), s.handle ?? '']));
  return posts.map((p) => {
    const mine = conversations.filter((c) => c.postUri === p.uri);
    return postView(p, handle.get(String(p.sourceId)) ?? '', { open: mine.filter((c) => c.status === 'open').length, unread: mine.filter((c) => unreadFor(c, reads.get(String(c._id)))).length });
  });
}

/** One of our posts in full, with every conversation under it (each commenter is its own item). */
export async function getPost(viewer: CompanyViewer, postId: string): Promise<Result<{ post: PostView; conversations: QueueItem[] }>> {
  const id = oid(postId);
  const post = id ? await CommsPost.findOne({ _id: id, organizationId: viewer.organizationId }).lean<PostRow>() : null;
  if (!post) return { ok: false, status: 404, error: 'Post not found.' };
  const inboxes = await workingInboxes(viewer);
  if (!inboxes.some((i) => String(i._id) === String(post.inboxId))) return { ok: false, status: 404, error: 'Post not found.' };
  const rows = await CommsConversation.find({ organizationId: viewer.organizationId, inboxId: post.inboxId, postUri: post.uri }).sort({ lastMessageAt: -1 }).limit(100).lean<ConversationRow[]>();
  const items = await queueItems(viewer, rows, inboxes);
  const source = await CommsSource.findOne({ _id: post.sourceId }).select('handle').lean<{ handle?: string }>();
  return { ok: true, post: postView(post, source?.handle ?? '', { open: items.filter((i) => i.status === 'open').length, unread: items.filter((i) => i.unread).length }), conversations: items };
}

/** "Sync now": every Bluesky source in the viewer's inboxes. */
export async function sourcesForViewer(viewer: CompanyViewer): Promise<Types.ObjectId[]> {
  const inboxes = await workingInboxes(viewer);
  const sources = await CommsSource.find({ organizationId: viewer.organizationId, inboxId: { $in: inboxes.map((i) => i._id) }, channel: 'bluesky' }).select('_id').lean();
  return sources.map((s) => s._id);
}
