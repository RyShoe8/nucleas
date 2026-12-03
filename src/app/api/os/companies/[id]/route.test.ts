import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const mocks = vi.hoisted(() => ({
  role: 'Administrator' as 'Administrator' | 'Manager' | 'User',
  findCompany: vi.fn(),
  save: vi.fn(),
  activity: vi.fn(),
  profile: vi.fn(),
  projects: vi.fn(),
  connections: vi.fn(),
  citations: vi.fn(),
  voice: vi.fn(),
  marketing: vi.fn(),
  overview: vi.fn(),
  completedOverview: vi.fn(),
  connected: vi.fn(async () => [] as { network: string; url: string }[]),
  refetch: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('@/lib/companies/osRouteContext', () => ({
  requireCompanyViewer: async () => ({ userId: 'a'.repeat(24), organizationId: 'b'.repeat(24), employeeId: 'c'.repeat(24), role: mocks.role }),
}));
vi.mock('@/lib/companies/companyProfile', () => ({
  getCompanyProfile: (...args: unknown[]) => mocks.profile(...args),
  isCompanyManager: (viewer: { role: string }) => viewer.role === 'Administrator' || viewer.role === 'Manager',
}));
vi.mock('@/lib/models/Client', () => ({ default: { findOne: (...args: unknown[]) => mocks.findCompany(...args) } }));
vi.mock('@/lib/models/Project', () => ({ default: { aggregate: (...args: unknown[]) => mocks.projects(...args) } }));
vi.mock('@/lib/models/BrandVoice', () => ({ BrandVoice: { findOne: () => ({ select: () => ({ lean: () => mocks.voice() }) }) } }));
vi.mock('@/lib/models/MarketingPlan', () => ({ MarketingPlan: { findOne: () => ({ select: () => ({ lean: () => mocks.marketing() }) }) } }));
vi.mock('@/lib/models/PropertyOverview', () => ({ PropertyOverview: { findOne: () => ({ sort: () => ({ select: () => ({ lean: () => mocks.overview() }) }) }), exists: () => mocks.completedOverview() } }));
vi.mock('@/lib/models/BrandAsset', () => ({ BrandAsset: { findOne: () => ({ select: () => ({ lean: async () => null }) }) } }));
vi.mock('@/lib/models/CompanyAssistantTurn', () => ({ CompanyAssistantTurn: { aggregate: (...args: unknown[]) => mocks.citations(...args) } }));
vi.mock('@/lib/integrations/connections', () => ({ listCompanyConnections: (...args: unknown[]) => mocks.connections(...args) }));
vi.mock('@/lib/companies/connectedSocialLinks', async () => ({ ...(await vi.importActual<object>('@/lib/companies/connectedSocialLinks')), connectedSocialLinks: () => mocks.connected() }));
vi.mock('@/lib/companies/activityLog', () => ({ recordActivity: (...args: unknown[]) => mocks.activity(...args) }));
vi.mock('@/lib/metrics/siteHistory', () => ({ refetchSiteHistory: (...args: unknown[]) => mocks.refetch(...args) }));

import { GET, PATCH } from './route';

const companyId = 'd'.repeat(24);
const request = (domain: unknown) => new NextRequest(`https://os.nucleas.test/api/os/companies/${companyId}`, {
  method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ domain }),
});

describe('company production domain', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.role = 'Administrator';
    mocks.save.mockResolvedValue(undefined);
    mocks.activity.mockResolvedValue(undefined);
    mocks.profile.mockResolvedValue({ id: companyId, name: 'PlayBound', relationship: 'owned' });
    mocks.projects.mockResolvedValue([]);
    mocks.voice.mockResolvedValue(null);
    mocks.marketing.mockResolvedValue(null);
    mocks.overview.mockResolvedValue(null);
    mocks.completedOverview.mockResolvedValue(null);
    mocks.connections.mockResolvedValue([]);
    mocks.citations.mockResolvedValue([
      { _id: 'https://example.com/a', firstSeen: new Date('2026-09-01T00:00:00Z') },
      { _id: 'https://example.com/b', firstSeen: new Date('2026-09-20T00:00:00Z') },
    ]);
  });

  it('normalizes and saves a production URL as the canonical hostname', async () => {
    const company = { domain: undefined as string | undefined, save: mocks.save };
    mocks.findCompany.mockResolvedValue(company);
    const response = await PATCH(request('https://www.SeniorByDesign.com/'), { params: Promise.resolve({ id: companyId }) });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ domain: 'seniorbydesign.com' });
    expect(company.domain).toBe('seniorbydesign.com');
    expect(mocks.findCompany).toHaveBeenCalledWith({ _id: companyId, organizationId: 'b'.repeat(24) });
    expect(mocks.activity).toHaveBeenCalledWith(expect.objectContaining({ title: 'Production domain set', detail: 'seniorbydesign.com' }));
  });

  it('rejects paths and does not write', async () => {
    const response = await PATCH(request('https://seniorbydesign.com/admin'), { params: Promise.resolve({ id: companyId }) });
    expect(response.status).toBe(400);
    expect(mocks.findCompany).not.toHaveBeenCalled();
  });

  it('saves and clears the subreddit, recording activity after the save', async () => {
    const company = { domain: 'x.com', subreddit: undefined as string | undefined, save: mocks.save };
    mocks.findCompany.mockResolvedValue(company);
    const set = await PATCH(new NextRequest(`https://os.nucleas.test/api/os/companies/${companyId}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ subreddit: 'https://www.reddit.com/r/TheFrugalGambler/' }) }), { params: Promise.resolve({ id: companyId }) });
    expect(await set.json()).toEqual({ subreddit: 'TheFrugalGambler' });
    expect(company.subreddit).toBe('TheFrugalGambler');
    expect(company.domain).toBe('x.com');
    expect(mocks.activity).toHaveBeenCalledWith(expect.objectContaining({ title: 'Subreddit set', detail: 'r/TheFrugalGambler' }));
    const cleared = await PATCH(new NextRequest(`https://os.nucleas.test/api/os/companies/${companyId}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ subreddit: '' }) }), { params: Promise.resolve({ id: companyId }) });
    expect(await cleared.json()).toEqual({ subreddit: null });
    expect(company.subreddit).toBeUndefined();
  });

  it('rejects an invalid subreddit without writing', async () => {
    const response = await PATCH(new NextRequest(`https://os.nucleas.test/api/os/companies/${companyId}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ subreddit: 'u/someone' }) }), { params: Promise.resolve({ id: companyId }) });
    expect(response.status).toBe(400);
    expect(mocks.findCompany).not.toHaveBeenCalled();
  });

  it('saves extra websites once each, dropping the main site written with www.', async () => {
    const stored: Record<string, unknown> = { websites: undefined };
    const company = { domain: 'frugalgambler.club', save: mocks.save, get: (k: string) => stored[k], set: (k: string, v: unknown) => { stored[k] = v; } };
    mocks.findCompany.mockResolvedValue(company);
    const body = { websites: ['https://www.FrugalGambler.club/', 'www.dealsblog.example', 'dealsblog.example'] };
    const response = await PATCH(new NextRequest(`https://os.nucleas.test/api/os/companies/${companyId}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }), { params: Promise.resolve({ id: companyId }) });
    expect(await response.json()).toEqual({ websites: ['frugalgambler.club', 'dealsblog.example'] });
    expect(stored.websites).toEqual(['dealsblog.example']);
    expect(mocks.activity).toHaveBeenCalledWith(expect.objectContaining({ title: 'Websites updated' }));
    expect(mocks.refetch).toHaveBeenCalledWith('b'.repeat(24), companyId);
  });

  it('rejects a website with a path, or too many, without writing', async () => {
    for (const websites of [['dealsblog.example/admin'], Array.from({ length: 21 }, (_, i) => `site${i}.example`), 'dealsblog.example']) {
      const response = await PATCH(new NextRequest(`https://os.nucleas.test/api/os/companies/${companyId}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ websites }) }), { params: Promise.resolve({ id: companyId }) });
      expect(response.status).toBe(400);
    }
    expect(mocks.findCompany).not.toHaveBeenCalled();
    expect(mocks.refetch).not.toHaveBeenCalled();
  });

  it('changes a company between client, our business and operating company, and logs it', async () => {
    const stored: Record<string, unknown> = {};
    const company = { domain: 'x.com', save: mocks.save, get: (k: string) => stored[k], set: (k: string, v: unknown) => { stored[k] = v; } };
    mocks.findCompany.mockResolvedValue(company);
    const send = (relationship: unknown) => PATCH(new NextRequest(`https://os.nucleas.test/api/os/companies/${companyId}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ relationship }) }), { params: Promise.resolve({ id: companyId }) });
    // A company saved before the field existed counts as a client.
    expect(await (await send('owned')).json()).toEqual({ relationship: 'owned' });
    expect(stored.relationship).toBe('owned');
    expect(mocks.activity).toHaveBeenCalledWith(expect.objectContaining({ title: 'Company type changed', detail: 'Client → Our business' }));
    mocks.activity.mockClear();
    await send('owned');
    expect(mocks.activity).not.toHaveBeenCalled();
    expect((await send('partner')).status).toBe(400);
    mocks.role = 'User';
    expect((await send('client')).status).toBe(403);
    expect(stored.relationship).toBe('owned');
  });

  it('reports whether the company has an approved Voice', async () => {
    const get = async () => (await (await GET(new NextRequest(`https://os.nucleas.test/api/os/companies/${companyId}`), { params: Promise.resolve({ id: companyId }) })).json()).voiceStatus;
    expect(await get()).toBe('none');
    mocks.voice.mockResolvedValue({ status: 'draft', persona: 'Write like a fellow player.' });
    expect(await get()).toBe('draft');
    mocks.voice.mockResolvedValue({ status: 'approved', persona: 'Write like a fellow player.' });
    expect(await get()).toBe('approved');
    // Approved with no persona text is not a usable Voice.
    mocks.voice.mockResolvedValue({ status: 'approved', persona: '   ' });
    expect(await get()).toBe('none');
  });

  it('reports saved approvals and preserves the available overview when a refresh fails', async () => {
    const get = async () => (await GET(new NextRequest(`https://os.nucleas.test/api/os/companies/${companyId}`), { params: Promise.resolve({ id: companyId }) })).json();
    expect(await get()).toMatchObject({ marketingStatus: 'none', overviewStatus: 'none', hasCompletedOverview: false });
    mocks.overview.mockResolvedValue({ status: 'failed' });
    mocks.completedOverview.mockResolvedValue({ _id: 'older-success' });
    for (const status of ['draft', 'approved', 'rejected']) {
      mocks.marketing.mockResolvedValue({ status });
      expect(await get()).toMatchObject({ marketingStatus: status, overviewStatus: 'failed', hasCompletedOverview: true });
    }
  });

  it('shows connected Bluesky and Facebook accounts as social links without duplicating listed ones', async () => {
    mocks.profile.mockResolvedValue({ id: companyId, name: 'PlayBound', socialLinks: [{ network: 'reddit', url: 'https://www.reddit.com/r/PlayBoundGaming' }] });
    mocks.connected.mockResolvedValue([{ network: 'bluesky', url: 'https://bsky.app/profile/playbound.bsky.social' }, { network: 'reddit', url: 'https://reddit.com/dupe' }]);
    const body = await (await GET(new NextRequest(`https://os.nucleas.test/api/os/companies/${companyId}`), { params: Promise.resolve({ id: companyId }) })).json();
    expect(body.company.socialLinks).toEqual([{ network: 'reddit', url: 'https://www.reddit.com/r/PlayBoundGaming' }, { network: 'bluesky', url: 'https://bsky.app/profile/playbound.bsky.social' }]);
  });

  it('allows only managers and administrators', async () => {
    mocks.role = 'User';
    const response = await PATCH(request('seniorbydesign.com'), { params: Promise.resolve({ id: companyId }) });
    expect(response.status).toBe(403);
    expect(mocks.findCompany).not.toHaveBeenCalled();
  });

  it('returns the company AI citation count for its stat card', async () => {
    const response = await GET(new NextRequest(`https://os.nucleas.test/api/os/companies/${companyId}`), { params: Promise.resolve({ id: companyId }) });
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body).toMatchObject({ stats: { aiCitations: 2 } });
    expect(body.stats.aiCitationSeries).toHaveLength(28);
    expect(body.stats.aiCitationSeries.at(-1)).toMatchObject({ value: 2 });
    expect(mocks.citations).toHaveBeenCalledWith(expect.arrayContaining([
      expect.objectContaining({ $match: expect.objectContaining({ role: 'assistant' }) }),
      expect.objectContaining({ $group: expect.objectContaining({ firstSeen: { $min: '$createdAt' } }) }),
    ]));
  });
});
