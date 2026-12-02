import { describe, expect, it } from 'vitest';
import { chatMessage, conversationKey, flattenThread, isInbound, normalizeEmbed, otherMember, postFields, postUrl, rootOfKey } from './parse';

const OWN = 'did:plc:ours';
const ourPost = `at://${OWN}/app.bsky.feed.post/root1`;
const theirPost = 'at://did:plc:alice/app.bsky.feed.post/a1';

describe('Bluesky parsing for Comms', () => {
  it('builds bsky.app links from post URIs', () => {
    expect(postUrl(theirPost, 'alice.bsky.social')).toBe('https://bsky.app/profile/alice.bsky.social/post/a1');
    expect(postUrl(theirPost)).toBe('https://bsky.app/profile/did%3Aplc%3Aalice/post/a1');
    expect(postUrl('https://example.com')).toBe('');
  });

  it('keys replies under our post per person, and other threads by their root', () => {
    const underOurs = conversationKey(theirPost, { reply: { root: { uri: ourPost }, parent: { uri: ourPost } } }, 'did:plc:alice', OWN);
    expect(underOurs).toBe(`${ourPost}#did:plc:alice`);
    expect(rootOfKey(underOurs)).toBe(ourPost);
    const elsewhere = 'at://did:plc:bob/app.bsky.feed.post/b0';
    expect(conversationKey(theirPost, { reply: { root: { uri: elsewhere } } }, 'did:plc:alice', OWN)).toBe(elsewhere);
    expect(conversationKey(theirPost, {}, 'did:plc:alice', OWN)).toBe(theirPost);
  });

  it('keeps images, link cards, quotes and video, and drops unsafe links', () => {
    expect(normalizeEmbed({ $type: 'app.bsky.embed.images#view', images: [{ thumb: 'https://cdn.bsky.app/t.jpg', fullsize: 'https://cdn.bsky.app/f.jpg', alt: 'A cat' }, { thumb: 'javascript:alert(1)' }] })).toEqual({
      images: [{ thumb: 'https://cdn.bsky.app/t.jpg', full: 'https://cdn.bsky.app/f.jpg', alt: 'A cat' }],
    });
    expect(normalizeEmbed({ $type: 'app.bsky.embed.external#view', external: { uri: 'javascript:alert(1)', title: 'x' } })).toBeUndefined();
    expect(normalizeEmbed({ $type: 'app.bsky.embed.external#view', external: { uri: 'http://example.com/a', title: 'Example', description: 'D', thumb: 'https://cdn/x.jpg' } })).toEqual({
      external: { uri: 'http://example.com/a', title: 'Example', description: 'D', thumb: 'https://cdn/x.jpg' },
    });
    expect(normalizeEmbed({ $type: 'app.bsky.embed.video#view', playlist: 'https://video.bsky.app/p.m3u8', thumbnail: 'https://video.bsky.app/t.jpg' })).toEqual({
      video: { playlist: 'https://video.bsky.app/p.m3u8', thumbnail: 'https://video.bsky.app/t.jpg', alt: '' },
    });
    const quoted = { $type: 'app.bsky.embed.record#viewRecord', uri: theirPost, author: { handle: 'alice.bsky.social', displayName: 'Alice' }, value: { text: 'Original' } };
    expect(normalizeEmbed({ $type: 'app.bsky.embed.record#view', record: quoted })).toEqual({
      quote: { uri: theirPost, url: 'https://bsky.app/profile/alice.bsky.social/post/a1', handle: 'alice.bsky.social', displayName: 'Alice', text: 'Original' },
    });
    const withMedia = normalizeEmbed({ $type: 'app.bsky.embed.recordWithMedia#view', record: { record: quoted }, media: { $type: 'app.bsky.embed.images#view', images: [{ thumb: 'https://cdn/t.jpg', fullsize: 'https://cdn/f.jpg' }] } });
    expect(withMedia?.quote?.text).toBe('Original');
    expect(withMedia?.images).toHaveLength(1);
    expect(normalizeEmbed(null)).toBeUndefined();
  });

  it('turns a post view into fields with counts and reply refs', () => {
    const fields = postFields({
      uri: theirPost,
      cid: 'cid1',
      author: { did: 'did:plc:alice', handle: 'alice.bsky.social', displayName: 'Alice' },
      record: { text: 'Hi there', createdAt: '2026-12-01T10:00:00Z', reply: { root: { uri: ourPost, cid: 'r' }, parent: { uri: ourPost, cid: 'r' } } },
      likeCount: 3,
      replyCount: -1,
    });
    expect(fields).toMatchObject({ uri: theirPost, cid: 'cid1', text: 'Hi there', url: 'https://bsky.app/profile/alice.bsky.social/post/a1', replyRoot: { uri: ourPost, cid: 'r' }, stats: { likes: 3, replies: 0, reposts: 0, quotes: 0 } });
    expect(fields?.sentAt.toISOString()).toBe('2026-12-01T10:00:00.000Z');
    expect(postFields({ uri: 'nope' })).toBeNull();
  });

  it('takes in replies, mentions and quotes only', () => {
    expect(isInbound({ reason: 'reply', uri: theirPost })).toBe(true);
    expect(isInbound({ reason: 'like', uri: theirPost })).toBe(false);
    expect(isInbound({ reason: 'mention' })).toBe(false);
  });

  it('flattens a thread from its root through every reply', () => {
    const thread = {
      post: { uri: 'at://x/app.bsky.feed.post/2' },
      parent: { post: { uri: 'at://x/app.bsky.feed.post/1' } },
      replies: [{ post: { uri: 'at://x/app.bsky.feed.post/3' }, replies: [{ post: { uri: 'at://x/app.bsky.feed.post/4' } }] }, { $type: 'app.bsky.feed.defs#blockedPost' }],
    };
    expect(flattenThread(thread).map((p) => p.uri)).toEqual(['at://x/app.bsky.feed.post/1', 'at://x/app.bsky.feed.post/2', 'at://x/app.bsky.feed.post/3', 'at://x/app.bsky.feed.post/4']);
    expect(flattenThread({ post: { uri: 'at://x/app.bsky.feed.post/1' }, replies: [{ post: { uri: 'at://x/app.bsky.feed.post/2' }, replies: [{ post: { uri: 'at://x/app.bsky.feed.post/3' } }] }] }).map((p) => p.uri)).toEqual([
      'at://x/app.bsky.feed.post/1',
      'at://x/app.bsky.feed.post/2',
      'at://x/app.bsky.feed.post/3',
    ]);
  });

  it('reads direct-message conversations', () => {
    expect(otherMember({ members: [{ did: OWN, handle: 'us' }, { did: 'did:plc:alice', handle: 'alice' }] }, OWN).handle).toBe('alice');
    expect(chatMessage({ $type: 'chat.bsky.convo.defs#messageView', id: 'm1', text: 'hey', sender: { did: 'did:plc:alice' }, sentAt: '2026-12-01T10:00:00Z' })).toMatchObject({ id: 'm1', text: 'hey', senderDid: 'did:plc:alice' });
    expect(chatMessage({ $type: 'chat.bsky.convo.defs#deletedMessageView', id: 'm2' })).toBeNull();
  });
});
