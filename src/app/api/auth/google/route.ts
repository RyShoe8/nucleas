import { NextRequest, NextResponse } from 'next/server';
import { createLoginOAuthState } from '@/lib/auth/loginOauthState';
import { readDesktopGrant, validDesktopId } from '@/lib/auth/desktopGrant';
import { googleAuthUrl } from '@/lib/google/oauth';

/**
 * Initiate Google OAuth flow
 */
export async function GET(request: NextRequest) {
  try {
    const clientId = process.env.GOOGLE_CLIENT_ID;
    
    if (!clientId) {
      return NextResponse.json({ error: 'Google OAuth not configured' }, { status: 500 });
    }

    // Construct redirect URI from request URL to ensure it uses the correct domain
    const baseUrl = new URL(request.url).origin;
    const redirectUri = process.env.GOOGLE_REDIRECT_URI || `${baseUrl}/api/auth/google/callback`;

    // Get invitation token from query params if present
    const searchParams = request.nextUrl.searchParams;
    const invitationToken = searchParams.get('invitation');

    // Signed state token (CSRF protection); carries the invitation token if present
    const desktopId = request.cookies.get('desktop-login-return')?.value;
    const desktop = validDesktopId(desktopId) && (await readDesktopGrant(desktopId))?.callbackPort ? desktopId : undefined;
    const state = await createLoginOAuthState(invitationToken ?? undefined, desktop);

    // Google OAuth authorization URL
    const authUrl = googleAuthUrl({ clientId, redirectUri, state, scopes: ['openid', 'email', 'profile'], online: !!desktop });

    const response = NextResponse.redirect(authUrl);
    if (desktop) response.cookies.set('desktop-oauth-state', state, { httpOnly: true, secure: true, sameSite: 'lax', path: '/', maxAge: 600 });
    return response;
  } catch {
    // Google OAuth initiation error
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
