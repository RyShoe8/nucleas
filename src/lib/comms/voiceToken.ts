import { SignJWT } from 'jose';

/** Voice in live rooms runs on LiveKit. It is on when these three are set; otherwise clients negotiate a direct peer call. */
export function voiceConfig(
  env: Record<string, string | undefined> = process.env,
): { url: string; key: string; secret: string } | null {
  const url = env.LIVEKIT_URL?.trim(),
    key = env.LIVEKIT_API_KEY?.trim(),
    secret = env.LIVEKIT_API_SECRET?.trim();
  return url && key && secret ? { url, key, secret } : null;
}

/** Nucleas meetings keep their existing grants. External sessions start without screen or data publishing. */
export async function voiceToken(
  config: { key: string; secret: string },
  room: string,
  identity: string,
  name: string,
  now = Date.now(),
  external?: { camera: boolean },
): Promise<string> {
  const iat = Math.floor(now / 1000);
  return new SignJWT({
    name,
    video: {
      room,
      roomJoin: true,
      canPublish: true,
      canSubscribe: true,
      canPublishData: !external,
      ...(external ? { canPublishSources: external.camera ? ['microphone', 'camera'] : ['microphone'] } : {}),
    },
  })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setIssuer(config.key)
    .setSubject(identity)
    .setJti(`${identity}-${iat}`)
    .setIssuedAt(iat)
    .setNotBefore(iat)
    .setExpirationTime(iat + (external ? 60 : 2 * 60 * 60))
    .sign(new TextEncoder().encode(config.secret));
}
