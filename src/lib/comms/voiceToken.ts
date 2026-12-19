import { SignJWT } from 'jose';

/** Voice in live rooms runs on LiveKit. It is on when these three are set; otherwise clients negotiate a direct peer call. */
export function voiceConfig(env: Record<string, string | undefined> = process.env): { url: string; key: string; secret: string } | null {
  const url = env.LIVEKIT_URL?.trim(), key = env.LIVEKIT_API_KEY?.trim(), secret = env.LIVEKIT_API_SECRET?.trim();
  return url && key && secret ? { url, key, secret } : null;
}

/** A LiveKit access token that lets one person join one room's audio for two hours. */
export async function voiceToken(config: { key: string; secret: string }, room: string, identity: string, name: string, now = Date.now()): Promise<string> {
  const iat = Math.floor(now / 1000);
  return new SignJWT({ name, video: { room, roomJoin: true, canPublish: true, canSubscribe: true, canPublishData: true } })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setIssuer(config.key).setSubject(identity).setJti(`${identity}-${iat}`)
    .setIssuedAt(iat).setNotBefore(iat).setExpirationTime(iat + 2 * 60 * 60)
    .sign(new TextEncoder().encode(config.secret));
}
