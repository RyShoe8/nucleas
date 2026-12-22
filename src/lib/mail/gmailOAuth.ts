import { googleAuthUrl } from '@/lib/google/oauth';
import { oauthRedirectUri, signOAuthState, verifyOAuthState } from '@/lib/integrations/oauth';

/**
 * Gmail access: read, label and archive (gmail.modify, a RESTRICTED scope) and send (gmail.send, a sensitive
 * scope). Any scope that can read message bodies is restricted, so there is no lighter way to read mail through
 * the Gmail API. For your own and your clients' mailboxes the app can stay unverified (see docs/MAIL.md).
 */
export const GMAIL_SCOPES = [
  'https://www.googleapis.com/auth/gmail.modify',
  'https://www.googleapis.com/auth/gmail.send',
] as const;

const PURPOSE = 'mail-google';

export const gmailRedirectUri = (requestUrl: string) => oauthRedirectUri(requestUrl, '/api/os/mail/google/callback');

/** The state carries who is connecting and which company (if any) the mailbox should be filed under. */
export const createGmailState = (userId: string, companyId: string | null, desktopFlow?: string, returnTo?: 'comms', visibility?: 'team') =>
  signOAuthState(PURPOSE, { userId, companyId, desktopFlow, returnTo, visibility });

export async function verifyGmailState(token: string) {
  const state = await verifyOAuthState(PURPOSE, token);
  if (!state) return null;
  return {
    userId: state.userId,
    companyId: typeof state.companyId === 'string' ? state.companyId : null,
    ...(state.desktopFlow ? { desktopFlow: state.desktopFlow } : {}),
    ...(state.returnTo === 'comms' ? { returnTo: 'comms' as const } : {}),
    ...(state.visibility === 'team' ? { visibility: 'team' as const } : {}),
  };
}

export const buildGmailAuthUrl = (options: { clientId: string; redirectUri: string; state: string; loginHint?: string }) =>
  googleAuthUrl({ ...options, scopes: GMAIL_SCOPES, pickAccount: true });
