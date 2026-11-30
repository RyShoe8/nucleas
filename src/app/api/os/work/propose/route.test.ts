import { beforeEach, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
const mocks = vi.hoisted(() => ({ profile: vi.fn(), ask: vi.fn(), team: vi.fn(), manager: vi.fn() }));
vi.mock('@/lib/companies/osRouteContext', () => ({ requireCompanyViewer: async () => ({ organizationId: 'org', userId: 'user' }) }));
vi.mock('@/lib/companies/companyProfile', () => ({ getCompanyProfile: (...a: unknown[]) => mocks.profile(...a), isCompanyManager: () => mocks.manager() }));
vi.mock('@/lib/companies/teamAssignments', () => ({ companyAssignments: () => mocks.team() }));
vi.mock('@/lib/companies/upstreamContext', () => ({ upstreamContext: async () => 'Approved voice and company strategy' }));
vi.mock('@/lib/integrations/connections', () => ({ listCompanyConnections: async () => [{ status: 'connected', providerName: 'Analytics' }] }));
vi.mock('@/lib/ai/engine/ask', () => ({ askEngine: (...a: unknown[]) => mocks.ask(...a) }));
import { POST } from './route';
const request = () => new NextRequest('http://localhost/api/os/work/propose', { method: 'POST', body: JSON.stringify({ companyId: 'a'.repeat(24), request: 'Improve all of our current pages until they meet our standard', timezone: 'America/Chicago', level: 'medium' }) });
beforeEach(() => { vi.clearAllMocks(); mocks.manager.mockReturnValue(true); mocks.profile.mockResolvedValue({ id: 'a'.repeat(24), name: 'Example', description: 'Company', websites: ['example.com'] }); mocks.team.mockResolvedValue([{ active: true, id: 'employee', role: 'marketing', displayName: 'Avery', remit: 'Improve pages' }]); });
it('uses the shared planner with company guidance and offers an actual employee without executing work', async () => {
    mocks.ask.mockResolvedValue({ text: JSON.stringify({ mode: 'ongoing', role: 'marketing', standard: 'Cite reliable evidence for every factual claim.', gates: ['Review current sources'], rationale: 'Improve the existing collection' }), model: 'planner', costMicros: 123 });
    const res = await POST(request()); const { proposal } = await res.json();
    expect(proposal).toMatchObject({ mode: 'ongoing', assignedMemberId: 'employee', model: 'planner', sources: ['https://example.com'] });
    expect(mocks.ask).toHaveBeenCalledWith(expect.objectContaining({ need: 'plan', level: 'medium', organizationId: 'org', user: expect.stringContaining('Approved voice') }));
    expect(mocks.ask.mock.calls[0][0].user).toContain('Avery');
});
it('provides transparent defaults when the planner is unavailable, never invented sources', async () => {
    mocks.ask.mockRejectedValue(Error('Unavailable'));
    const { proposal } = await (await POST(request())).json();
    expect(proposal.fallback).toBe(true); expect(proposal.model).toBeUndefined(); expect(proposal.sources).toEqual(['https://example.com']);
});
it('checks permissions and company access before making a model call', async () => {
    mocks.manager.mockReturnValue(false); expect((await POST(request())).status).toBe(403);
    mocks.manager.mockReturnValue(true); mocks.profile.mockResolvedValue(null); expect((await POST(request())).status).toBe(404);
    expect(mocks.ask).not.toHaveBeenCalled();
});
