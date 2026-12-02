import { afterEach, expect, it, vi } from 'vitest';
import { buildGmailAuthUrl, createGmailState, gmailRedirectUri, verifyGmailState } from './gmailOAuth';

afterEach(() => vi.unstubAllEnvs());
it('retains the desktop completion flow when reconnecting a submission inbox', async () => {
    vi.stubEnv('NEXTAUTH_SECRET', 'test-only-gmail-state-key');
    const desktopFlow = 'a'.repeat(32);
    const state = await createGmailState('user', 'company', desktopFlow);
    expect(await verifyGmailState(state)).toMatchObject({ userId: 'user', companyId: 'company', desktopFlow });
    expect(await verifyGmailState(await createGmailState('user', null, 'not-a-flow'))).not.toHaveProperty('desktopFlow');
});

it('signs the Comms return destination without changing the registered callback', async () => {
    vi.stubEnv('NEXTAUTH_SECRET', 'test-only-gmail-state-key');
    const token = await createGmailState('user', null, undefined, 'comms');
    expect(await verifyGmailState(token)).toMatchObject({ userId: 'user', returnTo: 'comms' });
    const redirectUri = gmailRedirectUri('https://os.nucleas.app/api/os/mail/google/start?returnTo=comms')!;
    expect(redirectUri).toBe('https://os.nucleas.app/api/os/mail/google/callback');
    const url = new URL(buildGmailAuthUrl({ clientId: 'test', redirectUri, state: token }));
    expect(url.searchParams.get('redirect_uri')).toBe(redirectUri);
    expect(await verifyGmailState(`${token}tampered`)).toBeNull();
    expect(await verifyGmailState(await createGmailState('user', null))).not.toHaveProperty('returnTo');
    expect(gmailRedirectUri('https://untrusted.example/api/os/mail/google/start')).toBeNull();
});
