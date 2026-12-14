import { describe, expect, it } from 'vitest';
import { jwtVerify } from 'jose';
import { voiceConfig, voiceToken } from './voiceToken';

describe('voice tokens', () => {
  it('is off until all three settings exist', () => {
    expect(voiceConfig({ LIVEKIT_URL: 'wss://x', LIVEKIT_API_KEY: 'k' })).toBeNull();
    expect(voiceConfig({ LIVEKIT_URL: 'wss://x', LIVEKIT_API_KEY: 'k', LIVEKIT_API_SECRET: 's' })).toEqual({ url: 'wss://x', key: 'k', secret: 's' });
  });
  it('grants one room to one person, signed with the API secret', async () => {
    const token = await voiceToken({ key: 'APIkey', secret: 'a-long-enough-secret-for-hs256-signing' }, 'nucleas-o-r', 'u1', 'Ryan', Date.UTC(2026, 11, 13));
    const { payload } = await jwtVerify(token, new TextEncoder().encode('a-long-enough-secret-for-hs256-signing'), { currentDate: new Date(Date.UTC(2026, 11, 13, 0, 5)) });
    expect(payload).toMatchObject({ iss: 'APIkey', sub: 'u1', name: 'Ryan', video: { room: 'nucleas-o-r', roomJoin: true, canPublish: true } });
    expect(payload.exp! - payload.iat!).toBe(7200);
  });
});
