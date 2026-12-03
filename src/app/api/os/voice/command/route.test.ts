import { describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const state = vi.hoisted(() => ({ replies: [] as string[], user: '' }));

vi.mock('server-only', () => ({}));
vi.mock('@/lib/security/rateLimit', () => ({ enforceRateLimit: () => null, rateLimitKey: () => 'k' }));
vi.mock('@/lib/companies/osRouteContext', () => ({ requireCompanyViewer: async () => ({ userId: 'u', organizationId: 'org', role: 'Administrator' }) }));
vi.mock('@/lib/companies/companyProfile', () => ({ listCompanyProfiles: async () => [{ name: 'Frugal Gambler' }, { name: 'Playbound.club' }] }));
vi.mock('@/lib/ai/engine/ask', () => ({
    // Like the engine: a reply that fails validation sends the request on to the next model.
    askEngine: async (input: { user: string; validate: (t: string) => string | null }) => {
        state.user = input.user;
        for (const text of state.replies) if (!input.validate(text)) return { text, model: 'm', usedFallback: false };
        return null;
    },
}));

import { POST } from './route';

const body = {
    transcript: 'open the newsletter',
    screen: { app: 'Work', appId: 'work', headings: ['Work'], openApps: [], controls: [{ id: 'c1', kind: 'button', label: 'Weekly newsletter Needs review →' }] },
    apps: [{ id: 'work', title: 'Work' }],
    history: [],
};
const call = (b: unknown) => POST(new NextRequest('https://os.nucleas.test/api/os/voice/command', { method: 'POST', body: JSON.stringify(b) }));

describe('POST /api/os/voice/command', () => {
    it('returns the first usable step, with the screen and companies in the prompt', async () => {
        state.replies = ['{"action":"click","target":"c7"}', '{"action":"click","target":"c1","say":"Opening the newsletter.","done":true}'];
        const response = await call(body);
        expect(response.status).toBe(200);
        expect(await response.json()).toEqual({ step: { action: 'click', target: 'c1' }, say: 'Opening the newsletter.', done: true, risky: false });
        expect(state.user).toContain('c1 button: Weekly newsletter Needs review →');
        expect(state.user).toContain('Companies: Frugal Gambler, Playbound.club');
    });
    it('says so when no model gives a usable step', async () => {
        state.replies = ['nonsense'];
        expect((await call(body)).status).toBe(503);
    });
    it('rejects a malformed request', async () => {
        expect((await call({ transcript: '' })).status).toBe(400);
    });
});
