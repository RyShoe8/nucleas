import { afterEach, expect, it, vi } from 'vitest';
import { createGmailState, verifyGmailState } from './gmailOAuth';

afterEach(() => vi.unstubAllEnvs());
it('retains the desktop completion flow when reconnecting a submission inbox', async () => {
    vi.stubEnv('NEXTAUTH_SECRET', 'test-only-gmail-state-key');
    const desktopFlow = 'a'.repeat(32);
    const state = await createGmailState('user', 'company', desktopFlow);
    expect(await verifyGmailState(state)).toMatchObject({ userId: 'user', companyId: 'company', desktopFlow });
    expect(await verifyGmailState(await createGmailState('user', null, 'not-a-flow'))).not.toHaveProperty('desktopFlow');
});
