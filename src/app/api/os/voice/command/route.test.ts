import { beforeEach, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
const mocks = vi.hoisted(() => ({ ask: vi.fn(), metrics: vi.fn(), list: vi.fn(), save: vi.fn() }));
vi.mock('@/lib/companies/osRouteContext', () => ({ requireCompanyViewer: async () => ({ userId: 'u1', organizationId: 'org' }) }));
vi.mock('@/lib/companies/companyProfile', () => ({ listCompanyProfiles: async () => [{ id: 'fg', name: 'Frugal Gambler' }, { id: 'pb', name: 'PlayBound' }] }));
vi.mock('@/lib/ai/engine/ask', () => ({ askEngine: mocks.ask }));
vi.mock('@/lib/metrics/query', () => ({ getCompanyMetrics: mocks.metrics }));
vi.mock('@/lib/os/navigationLearning', () => ({ listNavigationPreferences: mocks.list, saveNavigationPreference: mocks.save }));
vi.mock('@/lib/security/rateLimit', () => ({ enforceRateLimit: () => null, rateLimitKey: () => 'test' }));
import { POST } from './route';
const request = (transcript: string, company = 'Frugal Gambler') => new NextRequest('https://nucleas.app/api/os/voice/command', { method: 'POST', body: JSON.stringify({ transcript, screen: { app: 'Company', company, headings: [], controls: [], openApps: [] }, apps: [{ id: 'company', title: 'Company' }], history: [] }) });
beforeEach(() => { vi.resetAllMocks(); mocks.metrics.mockResolvedValue({ metrics: [{ key: 'contacts_total', label: 'Email contacts', source: 'brevo' }] }); mocks.list.mockResolvedValue([]); });
it('returns the first usable step and includes observed screen controls and accessible companies', async () => {
    mocks.ask.mockImplementation(async input => {
        const replies = ['{"action":"click","target":"invented"}', '{"action":"click","target":"c1","say":"Opening the newsletter.","done":true}'];
        const text = replies.find(reply => !input.validate(reply)); return text ? { text } : null;
    });
    const body = { transcript: 'open the newsletter', screen: { app: 'Work', appId: 'work', headings: ['Work'], openApps: [], controls: [{ id: 'c1', kind: 'button', label: 'Weekly newsletter Needs review →' }] }, apps: [{ id: 'work', title: 'Work' }], history: [] };
    const response = await POST(new NextRequest('https://nucleas.app/api/os/voice/command', { method: 'POST', body: JSON.stringify(body) }));
    expect(await response.json()).toEqual({ step: { action: 'click', target: 'c1' }, say: 'Opening the newsletter.', done: true, risky: false });
    expect(mocks.ask.mock.calls[0][0].user).toContain('c1 button: Weekly newsletter Needs review →');
    expect(mocks.ask.mock.calls[0][0].user).toContain('Companies: Frugal Gambler, PlayBound');
});
it('reports unusable model output and rejects malformed requests', async () => {
    mocks.ask.mockResolvedValue({ text: 'nonsense' });
    expect((await POST(request('Open newsletter'))).status).toBe(503);
    expect((await POST(new NextRequest('https://nucleas.app/api/os/voice/command', { method: 'POST', body: JSON.stringify({ transcript: '' }) }))).status).toBe(400);
});
it('grounds metric navigation in this company and avoids the unavailable subscription dead end', async () => {
    mocks.ask.mockResolvedValue({ text: JSON.stringify({ action: 'open_app', app: 'company', company: 'Frugal Gambler', metric: 'subscribers_active', say: 'Opening' }) });
    const response = await POST(request('How many subscribers do we have?'));
    expect((await response.json()).step).toMatchObject({ section: 'analytics', metric: 'contacts_total' });
    expect(mocks.metrics).toHaveBeenCalledWith(expect.anything(), 'fg', expect.anything());
    expect(mocks.ask.mock.calls[0][0].user).toContain('contacts_total');
});
it('saves an explicit audio or typed correction and supplies saved hints next time', async () => {
    mocks.ask.mockResolvedValue({ text: JSON.stringify({ action: 'remember_navigation', phrase: 'subscribers', company: 'Frugal Gambler', section: 'analytics', metric: 'contacts_total', say: 'Saving' }) });
    const response = await POST(request('Remember, when I say subscribers, open email contacts.'));
    expect(mocks.save).toHaveBeenCalledWith(expect.objectContaining({ userId: 'u1' }), 'fg', { phrase: 'subscribers', section: 'analytics', metric: 'contacts_total' });
    expect((await response.json()).say).toContain('Saved your navigation preference');
    mocks.list.mockResolvedValue([{ phrase: 'subscribers', section: 'analytics', metric: 'contacts_total' }]);
    await POST(request('How many subscribers?')); expect(mocks.ask.mock.calls.at(-1)![0].user).toContain('Explicit navigation preferences');
});
it('does not save a model-invented preference during an ordinary request', async () => {
    mocks.ask.mockResolvedValue({ text: JSON.stringify({ action: 'remember_navigation', phrase: 'subscribers', section: 'analytics', metric: 'contacts_total', say: 'Saving' }) });
    await POST(request('Show the audience numbers')); expect(mocks.save).not.toHaveBeenCalled();
});
it('does not apply one company’s data to a different navigation target', async () => {
    mocks.metrics.mockImplementation(async (_v, id) => ({ metrics: id === 'pb' ? [{ key: 'subscribers_active' }] : [{ key: 'contacts_total' }] }));
    mocks.ask.mockResolvedValue({ text: JSON.stringify({ action: 'open_app', app: 'company', company: 'PlayBound', metric: 'subscribers_active', say: 'Opening' }) });
    const response = await POST(request('Show it'));
    expect((await response.json()).step.metric).toBe('subscribers_active');
    expect(mocks.metrics).toHaveBeenCalledWith(expect.anything(), 'pb', expect.anything());
});
