import { describe, expect, it, vi } from 'vitest';
import { PublishError, blueskyFacets, facebookTokenCanPost, publishToBluesky, publishToFacebook, splitBlueskyCredential } from './publishers';
import { blueskyPostRef, redditExampleText, redditJsonUrl } from './examples';
import { platformsNamed, recognizeRequest, wantsMailbox } from './setup';

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

it.each(['{"body":"An old broken draft', '(body): An old draft'])('blocks saved malformed Facebook drafts before any network request', async text => {
  const fetcher = vi.fn();
  await expect(publishToFacebook('test', { text, link: null }, fetcher)).rejects.toMatchObject({ code: 'rejected' });
  expect(fetcher).not.toHaveBeenCalled();
});

it('sends Facebook paragraph breaks unchanged', async () => {
  const fetcher = vi.fn().mockResolvedValue(json(200, { id: 'page_post' }));
  const text = 'This week\n\nA useful description.\nhttps://example.com/events';
  await publishToFacebook('test', { text, link: null }, fetcher);
  expect(new URLSearchParams(fetcher.mock.calls[0][1].body).get('message')).toBe(text);
});

describe('Bluesky', () => {
  it('uploads approved video bytes and creates a native video embed rather than a link',async()=>{
    const calls:{url:string;init?:RequestInit}[]=[];
    const fetcher=vi.fn(async(url:string,init?:RequestInit)=>{calls.push({url,init});if(url.endsWith('createSession'))return json(200,{accessJwt:'test',did:'did:plc:video',handle:'company.bsky.social'});if(url.includes('s3.rogly.net'))return new Response(new Uint8Array([1,2,3]));if(url.endsWith('uploadBlob'))return json(200,{blob:{$type:'blob',ref:{$link:'video-blob'},mimeType:'video/mp4',size:3}});if(url.endsWith('createRecord'))return json(200,{uri:'at://did:plc:video/app.bsky.feed.post/123'});throw Error(url);});
    expect(await publishToBluesky('company:test',{text:'Our approved demo',link:null,videoUrl:'https://s3.rogly.net/playbound/nucleas/creative/organizations/org/movie.mp4',videoBytes:3},fetcher)).toMatchObject({url:expect.stringContaining('/post/123')});
    const record=JSON.parse(String(calls.find(c=>c.url.endsWith('createRecord'))?.init?.body));expect(record.record.embed.$type).toBe('app.bsky.embed.video');expect(calls.find(c=>c.url.endsWith('uploadBlob'))?.init?.body).toBeInstanceOf(ReadableStream);
  });
  it('uses the Facebook video endpoint and keeps provider rejection visible',async()=>{
    const fetcher=vi.fn().mockResolvedValue(json(200,{id:'video-123'}));
    expect(await publishToFacebook('page-test',{text:'Our approved demo',link:null,videoUrl:'https://s3.rogly.net/playbound/nucleas/creative/organizations/org/movie.mp4'},fetcher)).toEqual({url:'https://www.facebook.com/video-123'});
    expect(fetcher.mock.calls[0][0]).toContain('/me/videos');expect(new URLSearchParams(fetcher.mock.calls[0][1].body).get('file_url')).toContain('movie.mp4');
    fetcher.mockResolvedValue(json(403,{error:{code:200,message:'Missing permission'}}));await expect(publishToFacebook('page-test',{text:'Demo',link:null,videoUrl:'https://s3.rogly.net/playbound/nucleas/creative/organizations/org/movie.mp4'},fetcher)).rejects.toThrow();
  });
  it('marks links and hashtags with UTF-8 byte offsets', () => {
    const text = 'Co-op 🎮 is back https://playbound.club/g #Gaming #42';
    const facets = blueskyFacets(text);
    expect(facets).toHaveLength(2);
    const bytes = new TextEncoder().encode(text);
    const slice = (f: (typeof facets)[number]) => new TextDecoder().decode(bytes.slice(f.index.byteStart, f.index.byteEnd));
    expect(slice(facets[0]!)).toBe('https://playbound.club/g');
    expect(slice(facets[1]!)).toBe('#Gaming');
  });

  it('needs handle:app-password', () => {
    expect(splitBlueskyCredential('@pb.bsky.social:abcd-efgh-ijkl-mnop')).toEqual({ identifier: 'pb.bsky.social', password: 'abcd-efgh-ijkl-mnop' });
    expect(() => splitBlueskyCredential('nopassword')).toThrow(PublishError);
  });

  it('posts with a link card and returns the post address', async () => {
    const calls: { url: string; body?: unknown }[] = [];
    const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined });
      if (url.endsWith('createSession')) return json(200, { accessJwt: 't', did: 'did:plc:1', handle: 'pb.bsky.social', didDoc: { service: [{ id: '#atproto_pds', serviceEndpoint: 'https://pds.example' }] } });
      if (url === 'https://playbound.club/cover.jpg') return new Response(new Uint8Array([1, 2, 3]), { status: 200, headers: { 'content-type': 'image/jpeg' } });
      if (url.endsWith('uploadBlob')) return json(200, { blob: { ref: 'b' } });
      if (url.endsWith('createRecord')) return json(200, { uri: 'at://did:plc:1/app.bsky.feed.post/3abc' });
      return json(404, {});
    });
    const out = await publishToBluesky('pb.bsky.social:abcd-efgh-ijkl-mnop', { text: 'New game!', link: 'https://playbound.club/games/x', linkTitle: 'X', imageUrl: 'https://playbound.club/cover.jpg' }, fetcher);
    expect(out.url).toBe('https://bsky.app/profile/pb.bsky.social/post/3abc');
    const record = calls.find((c) => c.url === 'https://pds.example/xrpc/com.atproto.repo.createRecord')!.body as { record: { embed: { external: { uri: string; thumb: unknown } } } };
    expect(record.record.embed.external).toMatchObject({ uri: 'https://playbound.club/games/x', thumb: { ref: 'b' } });
  });

  it('makes a tagged post a clickable picture card that really mentions the account, with no link in the text', async () => {
    const calls: { url: string; body: unknown }[] = [];
    const fetcher = vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input);
      calls.push({ url, body: typeof init?.body === 'string' ? JSON.parse(init.body) : null });
      if (url.includes('resolveHandle')) return json(200, { did: 'did:plc:bright' });
      if (url.endsWith('createSession')) return json(200, { accessJwt: 't', did: 'did:plc:1', handle: 'tailnote.io' });
      if (url.endsWith('uploadBlob')) return json(200, { blob: { ref: 'b' } });
      if (url.endsWith('createRecord')) return json(200, { uri: 'at://did:plc:1/app.bsky.feed.post/3abc' });
      if (url.endsWith('.jpg')) return new Response(new Uint8Array([255, 216]), { status: 200, headers: { 'content-type': 'image/jpeg' } });
      return json(404, {});
    });
    const text = 'Hi @bright.example, how did the launch go?';
    await publishToBluesky('t.bsky.social:abcd-efgh-ijkl-mnop', { text, link: 'https://tailnote.io/signature-example/abc', linkTitle: 'Concept', imageUrl: 'https://playbound.club/cover.jpg', imageRequired: true, taggedPost: true }, fetcher);
    const { record } = calls.find((c) => c.url.endsWith('createRecord'))!.body as { record: { embed: { external: { uri: string; thumb: unknown } }; facets: { index: { byteStart: number; byteEnd: number }; features: { did?: string }[] }[]; text: string } };
    expect(record.embed.external).toMatchObject({ uri: 'https://tailnote.io/signature-example/abc', thumb: { ref: 'b' } });
    expect(record.facets[0]).toMatchObject({ index: { byteStart: 3, byteEnd: 18 }, features: [{ did: 'did:plc:bright' }] });
    expect(record.text).toBe(text);
  });

  it('posts nothing when a tagged post names an account that does not exist, or tags nobody', async () => {
    const fetcher = vi.fn<typeof fetch>(async (input) => {
      const url = String(input);
      if (url.includes('resolveHandle')) return json(400, { error: 'InvalidRequest' });
      if (url.endsWith('createSession')) return json(200, { accessJwt: 't', did: 'did:plc:1', handle: 'tailnote.io' });
      if (url.endsWith('uploadBlob')) return json(200, { blob: { ref: 'b' } });
      if (url.endsWith('.jpg')) return new Response(new Uint8Array([255, 216]), { status: 200, headers: { 'content-type': 'image/jpeg' } });
      return json(404, {});
    });
    const input = { link: 'https://tailnote.io/x', imageUrl: 'https://playbound.club/cover.jpg', imageRequired: true, taggedPost: true };
    await expect(publishToBluesky('t:abcd-efgh-ijkl-mnop', { ...input, text: 'Hi @nobody.example' }, fetcher)).rejects.toThrow('could not find @nobody.example');
    await expect(publishToBluesky('t:abcd-efgh-ijkl-mnop', { ...input, text: 'Hi there' }, fetcher)).rejects.toThrow('does not tag anyone');
    expect(fetcher.mock.calls.some(([url]) => String(url).endsWith('createRecord'))).toBe(false);
  });

  it('leaves an ordinary post alone when a handle cannot be found', async () => {
    const fetcher = vi.fn<typeof fetch>(async (input) => {
      const url = String(input);
      if (url.endsWith('createSession')) return json(200, { accessJwt: 't', did: 'did:plc:1', handle: 'tailnote.io' });
      if (url.endsWith('createRecord')) return json(200, { uri: 'at://did:plc:1/app.bsky.feed.post/3abc' });
      return json(400, {});
    });
    await expect(publishToBluesky('t:abcd-efgh-ijkl-mnop', { text: 'Email us @ help or @someone.example', link: null }, fetcher)).resolves.toMatchObject({ url: expect.stringContaining('3abc') });
  });

  it('reports a rejected app password as needing reconnection', async () => {
    const fetcher = async () => json(401, { error: 'AuthenticationRequired' });
    await expect(publishToBluesky('pb:abcd-efgh-ijkl-mnop', { text: 'x', link: null }, fetcher)).rejects.toMatchObject({ code: 'needs_reauth' });
  });
});

describe('Facebook', () => {
  it('posts to the Page feed with the link', async () => {
    const fetcher = vi.fn(async (_url: string, init?: RequestInit) => {
      expect(String(init?.body)).toContain('link=https%3A%2F%2Fplaybound.club%2Fg');
      return json(200, { id: '123_456' });
    });
    expect(await publishToFacebook('tok', { text: 'Hi', link: 'https://playbound.club/g' }, fetcher)).toEqual({ url: 'https://www.facebook.com/123_456' });
  });

  it('posts the cover image as a photo with the link in the caption', async () => {
    const calls: { url: string; body: string }[] = [];
    const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, body: String(init?.body) });
      return json(200, { id: '999', post_id: '123_777' });
    });
    const out = await publishToFacebook('tok', { text: 'New: Wreckage', link: 'https://playbound.club/games/wreckage', imageUrl: 'https://media.moddb.com/cover.jpg' }, fetcher);
    expect(out).toEqual({ url: 'https://www.facebook.com/123_777' });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toContain('/me/photos');
    const body = new URLSearchParams(calls[0]!.body);
    expect(body.get('url')).toBe('https://media.moddb.com/cover.jpg');
    expect(body.get('caption')).toBe('New: Wreckage\n\nhttps://playbound.club/games/wreckage');
    expect(calls[0]!.body).not.toContain('tok');
  });

  it('does not repeat a link that is already in the text', async () => {
    const fetcher = vi.fn(async (_url: string, init?: RequestInit) => {
      expect(new URLSearchParams(String(init?.body)).get('caption')).toBe('See https://playbound.club/g');
      return json(200, { id: '5' });
    });
    await publishToFacebook('t', { text: 'See https://playbound.club/g', link: 'https://playbound.club/g', imageUrl: 'https://x.example/c.jpg' }, fetcher);
  });

  it('falls back to a link post only when Facebook will not take the image, never on a permission or token problem', async () => {
    const seen: string[] = [];
    const refusesImage = vi.fn(async (url: string) => {
      seen.push(url);
      return url.includes('/me/photos') ? json(400, { error: { code: 100, message: 'Invalid image' } }) : json(200, { id: '1_2' });
    });
    expect(await publishToFacebook('t', { text: 'Hi', link: 'https://playbound.club/g', imageUrl: 'https://x.example/c.jpg' }, refusesImage)).toEqual({ url: 'https://www.facebook.com/1_2' });
    expect(seen.map((u) => (u.includes('/me/photos') ? 'photo' : 'feed'))).toEqual(['photo', 'feed']);

    const noPermission = vi.fn(async () => json(403, { error: { code: 200 } }));
    await expect(publishToFacebook('t', { text: 'x', link: null, imageUrl: 'https://x.example/c.jpg' }, noPermission)).rejects.toMatchObject({ code: 'needs_permission' });
    expect(noPermission).toHaveBeenCalledTimes(1);
  });

  it('tells a missing permission from an expired token from a busy server', async () => {
    await expect(publishToFacebook('t', { text: 'x', link: null }, async () => json(403, { error: { code: 200, message: 'Requires pages_manage_posts' } }))).rejects.toMatchObject({ code: 'needs_permission' });
    await expect(publishToFacebook('t', { text: 'x', link: null }, async () => json(400, { error: { code: 190 } }))).rejects.toMatchObject({ code: 'needs_reauth' });
    await expect(publishToFacebook('t', { text: 'x', link: null }, async () => json(500, { error: { code: 2 } }))).rejects.toMatchObject({ code: 'unreachable' });
  });

  it('reads whether a token may post from debug_token', async () => {
    process.env.FACEBOOK_APP_ID = 'app';
    process.env.FACEBOOK_APP_SECRET = 'secret';
    expect(await facebookTokenCanPost('t', async () => json(200, { data: { is_valid: true, scopes: ['pages_show_list', 'pages_manage_posts'] } }))).toBe(true);
    expect(await facebookTokenCanPost('t', async () => json(200, { data: { is_valid: true, scopes: ['pages_show_list'] } }))).toBe(false);
    expect(await facebookTokenCanPost('t', async () => json(500, {}))).toBeNull();
    delete process.env.FACEBOOK_APP_ID;
    expect(await facebookTokenCanPost('t', async () => json(200, {}))).toBeNull();
  });
});

describe('example posts', () => {
  it('recognizes Bluesky and Reddit post links', () => {
    expect(blueskyPostRef('https://bsky.app/profile/playbound.bsky.social/post/3mxzclf2a4c2o')).toEqual({ handle: 'playbound.bsky.social', rkey: '3mxzclf2a4c2o' });
    expect(redditJsonUrl('https://www.reddit.com/r/PlayBoundGaming/comments/1x7phkv/new_game_release_deus_ex_online_coop/')).toBe('https://www.reddit.com/r/PlayBoundGaming/comments/1x7phkv/new_game_release_deus_ex_online_coop.json?raw_json=1');
    expect(redditJsonUrl('https://www.reddit.com/r/PlayBoundGaming/')).toBeNull();
  });

  it('turns a Reddit listing into title, body and link', () => {
    const listing = [{ data: { children: [{ data: { title: 'New Game Release: Deus Ex', selftext: 'Co-op is live.', url: 'https://playbound.club/games/deus-ex' } }] } }];
    expect(redditExampleText(listing)).toBe('Title: New Game Release: Deus Ex\n\nCo-op is live.\n\nLink: https://playbound.club/games/deus-ex');
  });
});

describe('recognizing a request', () => {
  it('knows publishing, link building and marketing plans, and leaves the rest to the designer', () => {
    expect(recognizeRequest('When a new game is published, post it to Facebook, Bluesky and Reddit')).toBe('social_publish');
    expect(recognizeRequest('Share every new article on our socials')).toBe('social_publish');
    expect(recognizeRequest('Every day, earn one dofollow backlink')).toBe('link_building');
    expect(recognizeRequest('Build a marketing plan for PlayBound')).toBe('marketing_plan');
    expect(recognizeRequest('Research Deadlock and add it to the catalog')).toBe('custom');
    expect(recognizeRequest('Add the best casino deals from our email to the Frugal Gambler admin')).toBe('admin_publish');
    expect(recognizeRequest('Post each new deal to our admin section')).toBe('admin_publish');
  });

  it('reads named platforms and inbox requests', () => {
    expect(platformsNamed('post to bsky and reddit')).toEqual(['bluesky', 'reddit']);
    expect(platformsNamed('post to our socials')).toEqual([]);
    expect(wantsMailbox('Post the best casino deals from our email to Bluesky')).toBe(true);
    expect(wantsMailbox('Post new games')).toBe(false);
  });
});

it('does not silently publish without an explicitly required image', async () => {
  const input = { text: 'Game Nights This Week', link: 'https://playbound.club/events', imageUrl: 'https://playbound.club/required.jpg', imageRequired: true };
  const facebook = vi.fn(async () => json(400, { error: { code: 100, message: 'Invalid image' } }));
  await expect(publishToFacebook('t', input, facebook)).rejects.toMatchObject({ code: 'rejected' });
  expect(facebook).toHaveBeenCalledTimes(1);
  const bluesky = vi.fn(async (url: string) => url.endsWith('createSession') ? json(200, { accessJwt: 't', did: 'did:plc:1', handle: 'pb' }) : json(404, {}));
  await expect(publishToBluesky('pb:abcd-efgh-ijkl-mnop', input, bluesky)).rejects.toMatchObject({ code: 'rejected' });
  expect(bluesky.mock.calls.some(([url]) => url.endsWith('createRecord'))).toBe(false);
});
