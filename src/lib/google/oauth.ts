type GoogleClient = { clientId: string; clientSecret: string };

/** The Google consent page. Offline access and consent are always asked for, so Google returns a refresh token; `online` skips both. */
export function googleAuthUrl(options: { clientId: string; redirectUri: string; state: string; scopes: readonly string[]; loginHint?: string; pickAccount?: boolean; includeGrantedScopes?: boolean; online?: boolean }): string {
  const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  url.searchParams.set('client_id', options.clientId);
  url.searchParams.set('redirect_uri', options.redirectUri);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('scope', options.scopes.join(' '));
  if (!options.online) {
    url.searchParams.set('access_type', 'offline');
    url.searchParams.set('prompt', options.pickAccount ? 'consent select_account' : 'consent');
  }
  if (options.includeGrantedScopes) url.searchParams.set('include_granted_scopes', 'true');
  url.searchParams.set('state', options.state);
  if (options.loginHint) url.searchParams.set('login_hint', options.loginHint);
  return url.toString();
}

/** Trades a sign-in code or a refresh token at Google's token endpoint. Callers read the reply, because each reports failures its own way. */
export function googleTokenRequest(
  grant: { grant_type: 'authorization_code'; code: string; redirect_uri: string } | { grant_type: 'refresh_token'; refresh_token: string },
  client: GoogleClient,
  fetchImpl: (url: string, init: RequestInit) => Promise<Response> = fetch
): Promise<Response> {
  return fetchImpl('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ ...grant, client_id: client.clientId, client_secret: client.clientSecret }),
    signal: AbortSignal.timeout(15_000),
  });
}

export async function refreshAccessToken(refreshToken: string): Promise<string> {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  if (!clientId || !clientSecret) throw new Error('Google OAuth not configured');
  const res = await googleTokenRequest({ grant_type: 'refresh_token', refresh_token: refreshToken }, { clientId, clientSecret });
  if (!res.ok) throw new Error('Failed to refresh Google access token');
  return ((await res.json()) as { access_token: string }).access_token;
}
