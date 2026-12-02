/**
 * Bluesky data as Comms stores it. Everything here is pure: it takes what the Bluesky API returned (untrusted, possibly
 * partial) and keeps only plain strings and numbers, capped, so a strange response can never break the inbox.
 */

export interface BskyPerson { did?: string; handle?: string; displayName?: string; avatar?: string }
export interface StrongRef { uri?: string; cid?: string }
export interface BskyPostRecord { text?: string; createdAt?: string; reply?: { root?: StrongRef; parent?: StrongRef } }
export interface BskyPostView {
  uri?: string;
  cid?: string;
  author?: BskyPerson;
  record?: BskyPostRecord;
  embed?: unknown;
  replyCount?: number;
  repostCount?: number;
  likeCount?: number;
  quoteCount?: number;
  indexedAt?: string;
}
export interface BskyNotification {
  uri?: string;
  cid?: string;
  author?: BskyPerson;
  reason?: string;
  record?: BskyPostRecord;
  indexedAt?: string;
}
export interface BskyChatMessage { $type?: string; id?: string; text?: string; sender?: { did?: string }; sentAt?: string }
export interface BskyConvo { id?: string; members?: BskyPerson[]; lastMessage?: BskyChatMessage; unreadCount?: number }

export interface CommsPerson { id: string; handle: string; displayName: string; avatar: string }
export interface CommsEmbed {
  images?: { thumb: string; full: string; alt: string }[];
  video?: { playlist: string; thumbnail: string; alt: string };
  external?: { uri: string; title: string; description: string; thumb: string };
  quote?: { uri: string; url: string; handle: string; displayName: string; text: string };
}

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '');
const httpsOnly = (v: unknown) => {
  const s = str(v, 2000);
  return /^https:\/\//i.test(s) ? s : '';
};
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {});

export function person(p: BskyPerson | undefined): CommsPerson {
  return { id: str(p?.did, 300), handle: str(p?.handle, 300), displayName: str(p?.displayName, 200), avatar: httpsOnly(p?.avatar) };
}

/** at://did/app.bsky.feed.post/rkey → the post's page on bsky.app. */
export function postUrl(uri: string, handle?: string): string {
  const m = /^at:\/\/([^/]+)\/app\.bsky\.feed\.post\/([^/?#]+)$/.exec(uri);
  if (!m) return '';
  return `https://bsky.app/profile/${encodeURIComponent(handle || m[1])}/post/${encodeURIComponent(m[2])}`;
}

/** The DID that wrote a post, from its URI. */
export const authorOfUri = (uri: string) => /^at:\/\/([^/]+)\//.exec(uri)?.[1] ?? '';

/**
 * Which conversation a post belongs to, so a back-and-forth stays one item:
 * - under one of our own posts: one conversation per person per post ("Alice on our launch post"), so fifty
 *   commenters are fifty items that can be claimed separately;
 * - in someone else's thread (we were replied to or mentioned there): one conversation per thread;
 * - a mention or quote that starts nothing: the post itself.
 */
export function conversationKey(uri: string, record: BskyPostRecord | undefined, authorDid: string, ownDid: string): string {
  const root = str(record?.reply?.root?.uri, 600) || uri;
  if (root !== uri && authorOfUri(root) === ownDid) return `${root}#${authorDid}`.slice(0, 600);
  return root;
}

/** The root post of a conversation key. */
export const rootOfKey = (key: string) => key.split('#')[0];

function images(view: Record<string, unknown>): CommsEmbed['images'] {
  const list = Array.isArray(view.images) ? view.images : [];
  const out = list.slice(0, 4).map((i) => ({ thumb: httpsOnly(obj(i).thumb), full: httpsOnly(obj(i).fullsize), alt: str(obj(i).alt, 1000) })).filter((i) => i.thumb || i.full);
  return out.length ? out : undefined;
}

function quoteOf(view: Record<string, unknown>): CommsEmbed['quote'] {
  // record#view → { record: viewRecord }; recordWithMedia#view → { record: { record: viewRecord } }
  const outer = obj(view.record);
  const rec = outer.$type === 'app.bsky.embed.record#viewRecord' || outer.value ? outer : obj(outer.record);
  const uri = str(rec.uri, 600);
  if (!uri) return undefined;
  const author = obj(rec.author);
  return { uri, url: postUrl(uri, str(author.handle, 300)), handle: str(author.handle, 300), displayName: str(author.displayName, 200), text: str(obj(rec.value).text, 3000) };
}

/** A post's embed view (images, video, link card, quoted post, or a quote with media) as plain fields. */
export function normalizeEmbed(raw: unknown): CommsEmbed | undefined {
  const view = obj(raw);
  const type = str(view.$type, 100);
  const out: CommsEmbed = {};
  const media = (m: Record<string, unknown>) => {
    const t = str(m.$type, 100);
    if (t.startsWith('app.bsky.embed.images')) out.images = images(m);
    else if (t.startsWith('app.bsky.embed.video')) {
      const playlist = httpsOnly(m.playlist);
      if (playlist) out.video = { playlist, thumbnail: httpsOnly(m.thumbnail), alt: str(m.alt, 1000) };
    } else if (t.startsWith('app.bsky.embed.external')) {
      const e = obj(m.external);
      // Link cards may point at plain http pages; never at javascript: or other schemes.
      const raw = str(e.uri, 2000);
      const uri = /^https?:\/\//i.test(raw) ? raw : '';
      if (uri) out.external = { uri, title: str(e.title, 300), description: str(e.description, 1000), thumb: httpsOnly(e.thumb) };
    }
  };
  if (type.startsWith('app.bsky.embed.recordWithMedia')) {
    media(obj(view.media));
    out.quote = quoteOf(view);
  } else if (type.startsWith('app.bsky.embed.record')) {
    out.quote = quoteOf(view);
  } else {
    media(view);
  }
  for (const k of Object.keys(out) as (keyof CommsEmbed)[]) if (!out[k]) delete out[k];
  return Object.keys(out).length ? out : undefined;
}

export interface PostFields {
  uri: string;
  cid: string;
  url: string;
  author: CommsPerson;
  text: string;
  embed: CommsEmbed | undefined;
  sentAt: Date;
  replyRoot?: { uri: string; cid: string };
  replyParent?: { uri: string; cid: string };
  stats: { likes: number; reposts: number; replies: number; quotes: number };
}

const count = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.floor(v) : 0);
const date = (...values: unknown[]) => {
  for (const v of values) {
    const d = typeof v === 'string' ? new Date(v) : null;
    if (d && !Number.isNaN(d.getTime())) return d;
  }
  return new Date();
};
const ref = (r: StrongRef | undefined) => (r?.uri && r?.cid ? { uri: str(r.uri, 600), cid: str(r.cid, 200) } : undefined);

/** A post view as one stored message or post. Null when it is not a usable post. */
export function postFields(view: BskyPostView): PostFields | null {
  const uri = str(view.uri, 600);
  if (!uri.startsWith('at://')) return null;
  const author = person(view.author);
  return {
    uri,
    cid: str(view.cid, 200),
    url: postUrl(uri, author.handle),
    author,
    text: str(view.record?.text, 10_000),
    embed: normalizeEmbed(view.embed),
    sentAt: date(view.record?.createdAt, view.indexedAt),
    replyRoot: ref(view.record?.reply?.root),
    replyParent: ref(view.record?.reply?.parent),
    stats: { likes: count(view.likeCount), reposts: count(view.repostCount), replies: count(view.replyCount), quotes: count(view.quoteCount) },
  };
}

export type InboundReason = 'reply' | 'mention' | 'quote';
export const INBOUND_REASONS: readonly InboundReason[] = ['reply', 'mention', 'quote'];

/** The notifications Comms takes in: replies, mentions and quotes. Likes, follows and reposts are counted on posts instead. */
export function isInbound(n: BskyNotification): n is BskyNotification & { reason: InboundReason; uri: string } {
  return INBOUND_REASONS.includes(n.reason as InboundReason) && typeof n.uri === 'string' && n.uri.startsWith('at://');
}

/** Flatten a getPostThread result into its posts (root first, then replies depth-first). Blocked or missing posts are skipped. */
export function flattenThread(thread: unknown, limit = 200): BskyPostView[] {
  const out: BskyPostView[] = [];
  const seen = new Set<string>();
  const add = (post: BskyPostView) => {
    if (out.length < limit && post.uri && !seen.has(post.uri)) {
      seen.add(post.uri);
      out.push(post);
    }
  };
  // The parents above the requested post (they carry no other replies), root first; then the post and every reply.
  const parents: BskyPostView[] = [];
  let up = obj(obj(thread).parent);
  for (let i = 0; i < 50 && up.post; i++, up = obj(up.parent)) parents.unshift(obj(up.post) as BskyPostView);
  parents.forEach(add);
  const visit = (node: Record<string, unknown>, depth: number) => {
    if (out.length >= limit || depth > 30) return;
    add(obj(node.post) as BskyPostView);
    const replies = Array.isArray(node.replies) ? node.replies : [];
    for (const r of replies) visit(obj(r), depth + 1);
  };
  visit(obj(thread), 0);
  return out;
}

/** The other person in a direct-message conversation. */
export function otherMember(convo: BskyConvo, ownDid: string): CommsPerson {
  const other = (convo.members ?? []).find((m) => m.did && m.did !== ownDid) ?? convo.members?.[0];
  return person(other);
}

export function chatMessage(m: BskyChatMessage): { id: string; text: string; senderDid: string; sentAt: Date } | null {
  if (!m.id || (m.$type && m.$type !== 'chat.bsky.convo.defs#messageView')) return null;
  return { id: str(m.id, 200), text: str(m.text, 10_000), senderDid: str(m.sender?.did, 300), sentAt: date(m.sentAt) };
}
