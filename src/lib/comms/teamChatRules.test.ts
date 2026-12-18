import { describe, expect, it } from 'vitest';
import { canSee, channelName, dmKeyFor, messageText, pickRoomRoles, roomRoles, roomTopic, roomTranscript, unreadSince, voiceRoomName } from './teamChatRules';

describe('team chat rules', () => {
  it('pairs direct messages the same way in either direction', () => { expect(dmKeyFor('b', 'a')).toBe(dmKeyFor('a', 'b')); });
  it('cleans channel names', () => {
    expect(channelName('#Launch Plan!')).toBe('launch-plan');
    expect(channelName(' a ')).toBeNull();
    expect(channelName(5)).toBeNull();
  });
  it('rejects empty and oversized messages', () => {
    expect(messageText('  hi \r\n there ')).toBe('hi \n there');
    expect(messageText('   ')).toBeNull();
    expect(messageText('x'.repeat(4001))).toBeNull();
  });
  it('opens channels without members to everyone, and others to members only', () => {
    expect(canSee({ kind: 'channel', memberUserIds: [] }, 'u1')).toBe(true);
    expect(canSee({ kind: 'channel', memberUserIds: ['u2'] }, 'u1')).toBe(false);
    expect(canSee({ kind: 'dm', memberUserIds: ['u1', 'u2'] }, 'u1')).toBe(true);
    expect(canSee({ kind: 'dm', memberUserIds: [] }, 'u1')).toBe(false);
  });
  it('counts a channel unread until the person reads past its last message', () => {
    const at = new Date('2026-12-13T10:00:00Z');
    expect(unreadSince({ lastMessageAt: at, reads: [] }, 'u1')).toBe(true);
    expect(unreadSince({ lastMessageAt: at, reads: [{ userId: 'u1', at: new Date('2026-12-13T11:00:00Z') }] }, 'u1')).toBe(false);
    expect(unreadSince({ reads: [] }, 'u1')).toBe(false);
  });
});

describe('live rooms', () => {
  it('opens rooms without members to everyone', () => { expect(canSee({ kind: 'room', memberUserIds: [] }, 'u1')).toBe(true); });
  it('cleans room topics', () => {
    expect(roomTopic('  Launch   week  ')).toBe('Launch week');
    expect(roomTopic('x')).toBeNull();
  });
  it('keeps the newest lines when the transcript is too long', () => {
    const lines = [{ who: 'Ryan', text: 'a'.repeat(50) }, { who: 'Kelly', text: 'hello', voice: true }];
    expect(roomTranscript(lines, 30)).toBe('Kelly (spoken): hello');
    expect(roomTranscript(lines).split('\n')).toHaveLength(2);
  });
  it('names voice rooms per organization', () => { expect(voiceRoomName('o1', 'r1')).toBe('nucleas-o1-r1'); });
});

describe('room teammates', () => {
  const allowed = (r: string) => ['seo', 'social', 'content'].includes(r);
  it('lists every teammate in a room, first one first, and reads older one-teammate rooms', () => {
    expect(roomRoles({ teammateRole: 'seo', teammateRoles: ['seo', 'social'] })).toEqual(['seo', 'social']);
    expect(roomRoles({ teammateRole: 'content' })).toEqual(['content']);
    expect(roomRoles({})).toEqual([]);
  });
  it('accepts several picks as a list, a comma list or one role, and refuses unknown ones', () => {
    expect(pickRoomRoles(['seo', 'social', 'seo'], allowed)).toEqual(['seo', 'social']);
    expect(pickRoomRoles('social,content', allowed)).toEqual(['social', 'content']);
    expect(pickRoomRoles(undefined, allowed)).toEqual([]);
    expect(pickRoomRoles('', allowed)).toEqual([]);
    expect(pickRoomRoles(['seo', 'boss'], allowed)).toBeNull();
    expect(pickRoomRoles(42, allowed)).toBeNull();
  });
});
