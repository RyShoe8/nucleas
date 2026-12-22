import { googleAuthUrl } from '@/lib/google/oauth';
import { oauthRedirectUri, signOAuthState, verifyOAuthState } from '@/lib/integrations/oauth';

/** Read-only scopes for company analytics + search data. `email` identifies which Google account was used. */
export const GOOGLE_INTEGRATION_SCOPES = [
  'https://www.googleapis.com/auth/analytics.readonly',
  'https://www.googleapis.com/auth/webmasters.readonly',
  'https://www.googleapis.com/auth/adsense.readonly',
  'email',
] as const;

const PURPOSE = 'integration-google';

export const googleIntegrationRedirectUri = (requestUrl: string) => oauthRedirectUri(requestUrl, '/api/os/integrations/google/callback');

export const createGoogleIntegrationState = (userId: string, companyId: string, desktopFlow?: string) => signOAuthState(PURPOSE, { userId, companyId, desktopFlow });

export async function verifyGoogleIntegrationState(token: string) {
  const state = await verifyOAuthState(PURPOSE, token);
  return state && typeof state.companyId === 'string' ? { ...state, companyId: state.companyId } : null;
}

export function buildGoogleIntegrationAuthUrl(options: { clientId: string; redirectUri: string; state: string; adManager?: boolean; googleAds?: boolean }): string {
  return googleAuthUrl({
    ...options,
    scopes: [...(options.googleAds ? ['email', 'https://www.googleapis.com/auth/adwords'] : GOOGLE_INTEGRATION_SCOPES), ...(options.adManager ? ['https://www.googleapis.com/auth/admanager'] : [])],
    includeGrantedScopes: true,
  });
}
