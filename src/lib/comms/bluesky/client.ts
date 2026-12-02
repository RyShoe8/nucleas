import { splitBlueskyCredential } from '@/lib/publishing/publishers';
import type { BskyConvo, BskyChatMessage, BskyNotification, BskyPostView } from './parse';

/**
 * A small Bluesky client for Comms: read notifications, threads, our own posts and direct messages, and reply.
 * It signs in with the company's app password (`handle:app-password`, the same credential publishing uses) and talks
 * to the account's own server (PDS), which forwards feed calls to Bluesky and chat calls to the chat service.
 */

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

export class BlueskyError extends Error {
  constructor(
    readonly kind: 'auth' | 'no_dm_access' | 'unreachable' | 'rejected',
    message: string
  ) {
    super(message);
  }
}

const TIMEOUT_MS = 15_000;
const CHAT_PROXY = 'did:web:api.bsky.chat#bsky_chat';
const ENTRYWAY = 'https://bsky.social';

export interface BlueskySession { accessJwt: string; did: string; handle: string; pds: string }

async function call<T>(fetcher: FetchLike, url: string, init: RequestInit, options: { chat?: boolean } = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetcher(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch {
    throw new BlueskyError('unreachable', 'Bluesky did not respond. It will be tried again.');
  }
  const body = (await res.json().catch(() => ({}))) as T & { error?: string; message?: string };
  if (!res.ok) {
    const error = String(body.error ?? '');
    const message = String(body.message ?? '');
    // An app password made without "Allow access to your direct messages" is refused by the chat service only.
    if (options.chat && (res.status === 401 || res.status === 403 || /scope|method|privileged/i.test(`${error} ${message}`))) {
      throw new BlueskyError('no_dm_access', 'This app password cannot read direct messages. Create one with "Allow access to your direct messages" ticked and reconnect Bluesky.');
    }
    if (res.status === 401 || ['AuthenticationRequired', 'ExpiredToken', 'InvalidToken', 'AccountTakedown'].includes(error)) {
      throw new BlueskyError('auth', 'Bluesky rejected the app password. Reconnect Bluesky in the company’s integrations.');
    }
    if (res.status >= 500 || res.status === 429) throw new BlueskyError('unreachable', `Bluesky returned ${res.status}. It will be tried again.`);
    throw new BlueskyError('rejected', `Bluesky refused the request${message ? `: ${message.slice(0, 200)}` : ` (${res.status})`}.`);
  }
  return body;
}

export async function createSession(credential: string, fetcher: FetchLike = fetch): Promise<BlueskySession> {
  let identifier: string;
  let password: string;
  try {
    ({ identifier, password } = splitBlueskyCredential(credential));
  } catch {
    throw new BlueskyError('auth', 'The Bluesky connection is not set up as handle:app-password. Reconnect it.');
  }
  const s = await call<{ accessJwt?: string; did?: string; handle?: string; didDoc?: { service?: { id?: string; serviceEndpoint?: string }[] } }>(fetcher, `${ENTRYWAY}/xrpc/com.atproto.server.createSession`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({ identifier, password }),
  });
  if (!s.accessJwt || !s.did) throw new BlueskyError('auth', 'Bluesky did not open a session. Reconnect Bluesky.');
  const pds = s.didDoc?.service?.find((x) => x.id === '#atproto_pds')?.serviceEndpoint?.replace(/\/$/, '');
  return { accessJwt: s.accessJwt, did: s.did, handle: s.handle ?? identifier, pds: pds && /^https:\/\//.test(pds) ? pds : ENTRYWAY };
}

export class BlueskyClient {
  constructor(
    readonly session: BlueskySession,
    private readonly fetcher: FetchLike = fetch
  ) {}

  private headers(chat = false): Record<string, string> {
    return { authorization: `Bearer ${this.session.accessJwt}`, accept: 'application/json', ...(chat ? { 'atproto-proxy': CHAT_PROXY } : {}) };
  }

  private get<T>(method: string, params: Record<string, string | number | string[] | undefined>, chat = false): Promise<T> {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) {
      if (v === undefined) continue;
      if (Array.isArray(v)) v.forEach((x) => q.append(k, x));
      else q.set(k, String(v));
    }
    return call<T>(this.fetcher, `${this.session.pds}/xrpc/${method}?${q.toString()}`, { headers: this.headers(chat) }, { chat });
  }

  private post<T>(method: string, body: unknown, chat = false): Promise<T> {
    return call<T>(this.fetcher, `${this.session.pds}/xrpc/${method}`, { method: 'POST', headers: { ...this.headers(chat), 'content-type': 'application/json' }, body: JSON.stringify(body) }, { chat });
  }

  listNotifications(cursor?: string, limit = 50) {
    return this.get<{ notifications?: BskyNotification[]; cursor?: string }>('app.bsky.notification.listNotifications', { limit, cursor, reasons: ['reply', 'mention', 'quote'] });
  }

  async getPosts(uris: string[]): Promise<BskyPostView[]> {
    const out: BskyPostView[] = [];
    for (let i = 0; i < uris.length; i += 25) {
      const res = await this.get<{ posts?: BskyPostView[] }>('app.bsky.feed.getPosts', { uris: uris.slice(i, i + 25) });
      out.push(...(res.posts ?? []));
    }
    return out;
  }

  getPostThread(uri: string) {
    return this.get<{ thread?: unknown }>('app.bsky.feed.getPostThread', { uri, depth: 10, parentHeight: 20 });
  }

  /** Our own top-level posts (no reposts, no replies), newest first, with counts. */
  getOwnPosts(limit = 30) {
    return this.get<{ feed?: { post?: BskyPostView; reason?: unknown }[] }>('app.bsky.feed.getAuthorFeed', { actor: this.session.did, limit, filter: 'posts_no_replies' });
  }

  async reply(text: string, root: { uri: string; cid: string }, parent: { uri: string; cid: string }, facets: unknown[]): Promise<{ uri: string; cid: string }> {
    const record = { $type: 'app.bsky.feed.post', text, createdAt: new Date().toISOString(), langs: ['en'], reply: { root, parent }, ...(facets.length ? { facets } : {}) };
    const res = await this.post<{ uri?: string; cid?: string }>('com.atproto.repo.createRecord', { repo: this.session.did, collection: 'app.bsky.feed.post', record });
    if (!res.uri || !res.cid) throw new BlueskyError('rejected', 'Bluesky did not confirm the reply.');
    return { uri: res.uri, cid: res.cid };
  }

  listConvos(limit = 20) {
    return this.get<{ convos?: BskyConvo[] }>('chat.bsky.convo.listConvos', { limit }, true);
  }

  getMessages(convoId: string, limit = 30) {
    return this.get<{ messages?: BskyChatMessage[] }>('chat.bsky.convo.getMessages', { convoId, limit }, true);
  }

  sendMessage(convoId: string, text: string) {
    return this.post<BskyChatMessage>('chat.bsky.convo.sendMessage', { convoId, message: { text } }, true);
  }
}
