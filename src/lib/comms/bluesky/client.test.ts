import { describe, expect, it } from 'vitest';
import { BlueskyClient, BlueskyError, createSession } from './client';

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('Bluesky client for Comms', () => {
  it('signs in with handle:app-password and talks to the account’s own server', async () => {
    const calls: string[] = [];
    const fetcher = async (url: string) => {
      calls.push(url);
      return json(200, { accessJwt: 'jwt', did: 'did:plc:us', handle: 'us.bsky.social', didDoc: { service: [{ id: '#atproto_pds', serviceEndpoint: 'https://pds.example.com/' }] } });
    };
    const session = await createSession('@us.bsky.social:abcd-efgh-ijkl-mnop', fetcher);
    expect(session).toEqual({ accessJwt: 'jwt', did: 'did:plc:us', handle: 'us.bsky.social', pds: 'https://pds.example.com' });
    expect(calls[0]).toBe('https://bsky.social/xrpc/com.atproto.server.createSession');
  });

  it('rejects a credential that is not handle:app-password', async () => {
    await expect(createSession('nope', async () => json(200, {}))).rejects.toMatchObject({ kind: 'auth' });
  });

  it('sends chat calls through the chat service and reports a password without DM access', async () => {
    const seen: { url: string; proxy: string | null }[] = [];
    const fetcher = async (url: string, init?: RequestInit) => {
      seen.push({ url, proxy: new Headers(init?.headers).get('atproto-proxy') });
      return json(401, { error: 'AuthMissing', message: 'Bad token method' });
    };
    const client = new BlueskyClient({ accessJwt: 'jwt', did: 'did:plc:us', handle: 'us', pds: 'https://pds.example.com' }, fetcher);
    const error = await client.listConvos().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(BlueskyError);
    expect((error as BlueskyError).kind).toBe('no_dm_access');
    expect(seen[0].url).toContain('https://pds.example.com/xrpc/chat.bsky.convo.listConvos');
    expect(seen[0].proxy).toBe('did:web:api.bsky.chat#bsky_chat');
  });

  it('maps an expired session on feed calls to reconnect, and server errors to try again', async () => {
    const client = (status: number, body: unknown) => new BlueskyClient({ accessJwt: 'jwt', did: 'd', handle: 'h', pds: 'https://p' }, async () => json(status, body));
    await expect(client(400, { error: 'ExpiredToken' }).listNotifications()).rejects.toMatchObject({ kind: 'auth' });
    await expect(client(503, {}).getOwnPosts()).rejects.toMatchObject({ kind: 'unreachable' });
    await expect(client(400, { error: 'InvalidRequest', message: 'bad' }).getPostThread('at://x')).rejects.toMatchObject({ kind: 'rejected' });
  });

  it('asks only for replies, mentions and quotes, and replies with root and parent refs', async () => {
    const requests: { url: string; body?: string }[] = [];
    const fetcher = async (url: string, init?: RequestInit) => {
      requests.push({ url, body: typeof init?.body === 'string' ? init.body : undefined });
      return json(200, url.includes('createRecord') ? { uri: 'at://d/app.bsky.feed.post/new', cid: 'c' } : { notifications: [] });
    };
    const client = new BlueskyClient({ accessJwt: 'jwt', did: 'did:plc:us', handle: 'us', pds: 'https://p' }, fetcher);
    await client.listNotifications();
    expect(requests[0].url).toContain('reasons=reply&reasons=mention&reasons=quote');
    const root = { uri: 'at://r', cid: 'rc' };
    const parent = { uri: 'at://p', cid: 'pc' };
    expect(await client.reply('Thanks!', root, parent, [])).toEqual({ uri: 'at://d/app.bsky.feed.post/new', cid: 'c' });
    const sent = JSON.parse(requests[1].body ?? '{}') as { repo: string; record: { text: string; reply: unknown } };
    expect(sent.repo).toBe('did:plc:us');
    expect(sent.record).toMatchObject({ text: 'Thanks!', reply: { root, parent } });
  });
});
