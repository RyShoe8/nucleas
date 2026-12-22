import { NextRequest, NextResponse } from 'next/server';
import connectDB from '@/lib/db/mongodb';
import User, { type IUser } from '@/lib/models/User';
import { createAccount, openInvitation } from '@/lib/auth/createAccount';
import { createSession } from '@/lib/auth/session';
import { verifyLoginOAuthState } from '@/lib/auth/loginOauthState';
import { effectiveRegistrationApproval } from '@/lib/auth/registrationApproval';
import { googleTokenRequest } from '@/lib/google/oauth';

/**
 * Handle Google OAuth callback
 */
export async function GET(request: NextRequest) {
  try {
    const searchParams = request.nextUrl.searchParams;
    const code = searchParams.get('code');
    const state = searchParams.get('state');
    const error = searchParams.get('error');

    if (error) {
      return NextResponse.redirect(new URL(`/login?error=${encodeURIComponent(error)}`, request.url));
    }

    if (!code) {
      return NextResponse.redirect(new URL('/login?error=no_code', request.url));
    }

    // Verify signed state (CSRF protection); the initiate route always sets it
    const statePayload = state ? await verifyLoginOAuthState(state) : null;
    if (!statePayload) {
      return NextResponse.redirect(new URL('/login?error=invalid_state', request.url));
    }
    if (statePayload.desktopRequestId && (request.cookies.get('desktop-oauth-state')?.value !== state || request.cookies.get('desktop-login-return')?.value !== statePayload.desktopRequestId)) {
      return NextResponse.redirect(new URL('/login?error=invalid_state', request.url));
    }

    const clientId = process.env.GOOGLE_CLIENT_ID;
    const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
    
    // Construct redirect URI from request URL to ensure it uses the correct domain
    const baseUrl = new URL(request.url).origin;
    const redirectUri = process.env.GOOGLE_REDIRECT_URI || `${baseUrl}/api/auth/google/callback`;

    if (!clientId || !clientSecret) {
      return NextResponse.redirect(new URL('/login?error=oauth_not_configured', request.url));
    }

    // Exchange code for tokens
    const tokenResponse = await googleTokenRequest({ grant_type: 'authorization_code', code, redirect_uri: redirectUri }, { clientId, clientSecret });

    if (!tokenResponse.ok) {
      // Token exchange error
      return NextResponse.redirect(new URL('/login?error=token_exchange_failed', request.url));
    }

    const tokens = await tokenResponse.json();
    const { access_token } = tokens;

    // Get user info from Google
    const userInfoResponse = await fetch('https://www.googleapis.com/oauth2/v2/userinfo', {
      headers: {
        Authorization: `Bearer ${access_token}`,
      },
    });

    if (!userInfoResponse.ok) {
      return NextResponse.redirect(new URL('/login?error=failed_to_get_user_info', request.url));
    }

    const googleUser = await userInfoResponse.json();
    const { id: googleId, email, name, picture } = googleUser;

    if (!email) {
      return NextResponse.redirect(new URL('/login?error=no_email', request.url));
    }

    await connectDB();

    let user: IUser | null = await User.findOne({ $or: [{ email: email.toLowerCase() }, { googleId }] });

    if (!user) {
      // The invitation token travels inside the verified state. An invalid or expired one is an ordinary new sign-up.
      const opened = statePayload.invitationToken ? await openInvitation(statePayload.invitationToken, email) : null;
      const problem = opened && 'problem' in opened ? opened.problem : null;
      if (problem === 'email_mismatch' || problem === 'already_accepted') {
        return NextResponse.redirect(new URL(`/login?error=${problem === 'email_mismatch' ? problem : 'invitation_already_accepted'}`, request.url));
      }
      user = await createAccount(
        { email, name: name || email.split('@')[0], profilePicture: picture, googleId, authProvider: 'google', emailVerified: true },
        opened && 'invitation' in opened ? opened : null
      );
    } else {
      // Existing user - update Google info if needed
      let userChanged = false;
      if (!user.googleId) {
        user.googleId = googleId;
        user.authProvider = 'google';
        userChanged = true;
        if (picture && !user.profilePicture) {
          user.profilePicture = picture;
        }
        if (name && !user.name) {
          user.name = name;
        }
      }
      if (!user.emailVerified) {
        user.emailVerified = true;
        user.emailVerificationTokenHash = undefined;
        user.emailVerificationExpires = undefined;
        userChanged = true;
      }
      if (userChanged) {
        await user.save();
      }
    }

    if (effectiveRegistrationApproval(user.registrationApproval) === 'pending') {
      return NextResponse.redirect(new URL('/pending-approval', request.url));
    }
    if (effectiveRegistrationApproval(user.registrationApproval) === 'rejected') {
      return NextResponse.redirect(new URL('/login?error=registration_rejected', request.url));
    }

    // Create session
    await createSession(user._id.toString(), user.email);

    const response = NextResponse.redirect(new URL(statePayload.desktopRequestId ? `/api/auth/desktop/complete?request=${statePayload.desktopRequestId}` : '/', request.url));
    if (statePayload.desktopRequestId) response.cookies.delete('desktop-oauth-state');
    return response;
  } catch {
    // Google OAuth callback error
    return NextResponse.redirect(new URL('/login?error=oauth_error', request.url));
  }
}
