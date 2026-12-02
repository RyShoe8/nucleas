import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { createGmailState } from '@/lib/mail/gmailOAuth';

const mocks = vi.hoisted(() => ({ viewer: vi.fn(), connect: vi.fn(), desktop: vi.fn() }));
vi.mock('@/lib/companies/osRouteContext', () => ({ requireCompanyViewer: mocks.viewer }));
vi.mock('@/lib/mail/accounts', () => ({ completeGmailConnection: mocks.connect }));
vi.mock('@/lib/integrations/desktopConnection', () => ({ completeDesktopConnection: mocks.desktop }));
import { GET } from './route';

beforeEach(() => {
    vi.stubEnv('NEXTAUTH_SECRET', 'test-only-callback-key');
    vi.clearAllMocks();
    mocks.viewer.mockResolvedValue({ userId: 'user' });
    mocks.connect.mockResolvedValue({ ok: true, emailAddress: 'test@example.com', fetched: 2 });
    mocks.desktop.mockResolvedValue(new Response('Return to Nucleas'));
});
afterEach(() => vi.unstubAllEnvs());

const request = (state: string, query = 'code=test') => new NextRequest(`https://os.nucleas.app/api/os/mail/google/callback?state=${state}&${query}`);

it('returns successful browser connections to Comms, while preserving legacy Mail links', async () => {
    for (const destination of ['comms', undefined] as const) {
        const result = await GET(request(await createGmailState('user', null, undefined, destination)));
        const url = new URL(result.headers.get('location')!);
        expect(url.searchParams.get('open')).toBe(destination ?? 'mail');
        expect(url.searchParams.get('mail_notice')).toContain('test@example.com connected');
    }
    expect(mocks.connect.mock.calls[0][1].redirectUri).toBe('https://os.nucleas.app/api/os/mail/google/callback');
});

it('returns cancellation to Comms and never connects a mailbox', async () => {
    const result = await GET(request(await createGmailState('user', null, undefined, 'comms'), 'error=access_denied'));
    const url = new URL(result.headers.get('location')!);
    expect(url.searchParams.get('open')).toBe('comms');
    expect(url.searchParams.get('mail_error')).toContain('cancelled');
    expect(mocks.connect).not.toHaveBeenCalled();
});

it('uses the desktop completion flow so the original Comms window refreshes', async () => {
    const desktopFlow = 'a'.repeat(32);
    await GET(request(await createGmailState('user', null, desktopFlow, 'comms')));
    expect(mocks.desktop).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ desktopFlow, returnTo: 'comms' }), expect.objectContaining({ integration_notice: expect.stringContaining('connected') }));
});

it('rejects another user’s state before exchanging a code', async () => {
    await GET(request(await createGmailState('someone-else', null, undefined, 'comms')));
    expect(mocks.connect).not.toHaveBeenCalled();
    expect(mocks.desktop).not.toHaveBeenCalled();
});
