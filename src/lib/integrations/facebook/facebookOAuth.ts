import { oauthRedirectUri, signOAuthState, verifyOAuthState } from '@/lib/integrations/oauth';

export const FACEBOOK_GRAPH = 'https://graph.facebook.com/v21.0';
/** The person picks which Pages to share in Facebook's own dialog. pages_manage_posts lets publishing jobs post to those Pages. */
export const FACEBOOK_SCOPES = ['pages_show_list', 'pages_read_engagement', 'pages_manage_posts'] as const;

export function facebookSignInConfigured(): boolean {
  return Boolean(process.env.FACEBOOK_APP_ID?.trim() && process.env.FACEBOOK_APP_SECRET?.trim());
}

const PURPOSE = 'integration-facebook';

export const facebookRedirectUri = (requestUrl: string) => oauthRedirectUri(requestUrl, '/api/os/integrations/facebook/callback');

export const createFacebookState = (userId: string, companyId: string, desktopFlow?: string) => signOAuthState(PURPOSE, { userId, companyId, desktopFlow });

export async function verifyFacebookState(token: string) {
  const state = await verifyOAuthState(PURPOSE, token);
  return state && typeof state.companyId === 'string' ? { ...state, companyId: state.companyId } : null;
}

export function buildFacebookAuthUrl(options: { appId: string; redirectUri: string; state: string }): string {
  const url = new URL('https://www.facebook.com/v21.0/dialog/oauth');
  url.searchParams.set('client_id', options.appId);
  url.searchParams.set('redirect_uri', options.redirectUri);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('scope', FACEBOOK_SCOPES.join(','));
  url.searchParams.set('state', options.state);
  return url.toString();
}
