import { randomUUID } from 'node:crypto';
import { SignJWT, jwtVerify, type JWTPayload } from 'jose';
import { NextRequest, NextResponse } from 'next/server';

/** Hosts allowed to receive a connection callback. Must also be registered with Google and Facebook. */
const ALLOWED_CALLBACK_HOSTS = ['os.nucleas.app', 'nucleas.app', 'os.localhost:3000', 'localhost:3000'];

/** The callback address on the host the person is signed in to, or null on any other host. */
export function oauthRedirectUri(requestUrl: string, callbackPath: string): string | null {
  const url = new URL(requestUrl);
  if (!ALLOWED_CALLBACK_HOSTS.includes(url.host)) return null;
  return `${url.hostname.endsWith('localhost') ? 'http:' : 'https:'}//${url.host}${callbackPath}`;
}

function stateKey(purpose: string): Uint8Array {
  const secret = process.env.NEXTAUTH_SECRET;
  if (!secret) throw new Error('NEXTAUTH_SECRET is required');
  return new TextEncoder().encode(`${purpose}:${secret}`);
}

/** Ten-minute signed state saying who is connecting. Each purpose has its own key, so one cannot stand in for another. */
export function signOAuthState(purpose: string, claims: { userId: string } & Record<string, unknown>): Promise<string> {
  return new SignJWT({ ...claims, purpose, nonce: randomUUID() })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime('10m')
    .sign(stateKey(purpose));
}

/** The claims of a valid, unexpired state for this purpose, else null. */
export async function verifyOAuthState(purpose: string, token: string): Promise<(JWTPayload & { userId: string; desktopFlow?: string }) | null> {
  try {
    const { payload } = await jwtVerify(token, stateKey(purpose));
    if (payload.purpose !== purpose || typeof payload.userId !== 'string') return null;
    const { desktopFlow: claimed, ...claims } = payload;
    const desktopFlow = desktopFlowId(claimed);
    return { ...claims, userId: payload.userId, ...(desktopFlow ? { desktopFlow } : {}) };
  } catch {
    return null;
  }
}

const desktopFlowId = (value: unknown) => (typeof value === 'string' && /^[a-f0-9]{32}$/.test(value) ? value : undefined);

/** The desktop app's id for this sign-in, when it started there. */
export const desktopFlowOf = (request: NextRequest) => desktopFlowId(request.nextUrl.searchParams.get('desktopFlow'));

/** Sends the browser back to the OS with a result to show. */
export function backToOs(request: NextRequest, params: Record<string, string>): NextResponse {
  const url = new URL('/', request.url);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  return NextResponse.redirect(url);
}
