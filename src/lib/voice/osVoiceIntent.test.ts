import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseOsVoiceIntent, executeOsVoiceIntent } from './osVoiceIntent';
import { parseIntentWithContext } from './parseIntentApi';
import { buildOsVoiceContext } from '@/components/os/voice/buildOsVoiceContext';

const hearth = { id: 'hearth', name: 'Hearth', domain: 'hearth.com' };
const playbound = { id: 'playbound', name: 'Playbound.club', domain: 'playbound.club' };
const context = buildOsVoiceContext({ openModuleIds: ['company'], focusedModuleId: 'company', focusedWindowId: '1' }, { moduleId: 'company', companyId: 'hearth', companyName: 'Hearth', section: 'overview' });
const deps = () => ({ companies: vi.fn(async () => [hearth, playbound]), open: vi.fn(), ask: vi.fn() });
afterEach(() => vi.unstubAllGlobals());
describe('OS voice and palette share workspace routing', () => {
    it('opens the dedicated GAM tool for the named company without putting speech in the window URL',async()=>{
        const d=deps();
        await executeOsVoiceIntent(parseOsVoiceIntent('Google Ad Manager, why is line item 27 behind for Hearth?',context),d);
        expect(d.open).toHaveBeenCalledWith('tools',{tool:'gam',companyId:'hearth'});
        expect(d.ask).not.toHaveBeenCalled();
    });
    it.each([
        ['open office', 'office', {}], ['open mail', 'comms', {view:'email',companyId:'hearth'}], ['open needs me', 'work', {view:'review',companyId:'hearth'}], ['show me all jobs', 'work', {}], ['open inbox', 'work', { companyId: 'hearth', view: 'review' }],
        ['open screenshot', 'tools', { tool: 'screenshot' }], ['open screen recorder', 'tools', { tool: 'recording' }],
        ['open recent captures', 'tools', { tool: 'recent' }], ['open marketing', 'marketing', { companyId: 'hearth' }],
        ['open video studio', 'video', { companyId: 'hearth' }],
        ['open audio studio', 'audio', { companyId: 'hearth' }],
        ['open audio editor for Playbound', 'audio', { companyId: 'playbound' }],
        ['open motion graphics', 'video', { companyId: 'hearth', editor: 'effectcraft' }],
        ['open EffectCraft for PlayBound', 'video', { companyId: 'playbound', editor: 'effectcraft' }],
        ['open FilmCraft', 'video', { companyId: 'hearth', editor: 'filmcraft' }],
        ['open brand voice', 'brand-voice', { companyId: 'hearth' }], ['give work', 'work', { create: '1', companyId: 'hearth' }],
        ['open library', 'company', { section: 'library', companyId: 'hearth' }], ['open connections', 'company', { section: 'connections' }],
    ])('%s opens the intended workspace', async (text, module, payload) => {
        const d = deps(); const result = await executeOsVoiceIntent(parseOsVoiceIntent(text, context), d);
        expect(result.success).toBe(true); expect(d.open).toHaveBeenCalledWith(module, expect.objectContaining(payload)); expect(d.ask).not.toHaveBeenCalled();
    });
    it('uses an explicit company instead of the currently focused company and carries the reporting period', async () => {
        const d = deps();
        await executeOsVoiceIntent(parseOsVoiceIntent('open analytics for PlayBound over the last 28 days', context), d);
        expect(d.open).toHaveBeenCalledWith('company', { companyId: 'playbound', companyName: 'Playbound.club', section: 'analytics', view: 'analytics', period: '28' });
    });
    it('lets the model reason about metric requests rather than matching a phrase', () => {
        expect(parseOsVoiceIntent('show me how many email subscribers we have for PlayBound', context).type).toBe('ASK_NUCLEAS');
    });
    it('keeps explanations and subscriber changes in Ask', () => {
        for (const text of ['Why did email subscribers fall?', 'Show me how to increase email subscribers', 'Delete email subscribers for PlayBound']) expect(parseOsVoiceIntent(text, context).type).toBe('ASK_NUCLEAS');
    });
    it('resolves possessive names and asks for a company when the portfolio has no focus', async () => {
        const d = deps(); await executeOsVoiceIntent(parseOsVoiceIntent("Open Hearth's people", context), d);
        expect(d.open).toHaveBeenCalledWith('company', expect.objectContaining({ companyId: 'hearth', section: 'people' }));
        await executeOsVoiceIntent(parseOsVoiceIntent('open analytics'), d); expect(d.open).toHaveBeenLastCalledWith('companies');
    });
    it('refuses ambiguous and unauthorized company scopes without guessing', async () => {
        const d = deps(); d.companies.mockResolvedValue([hearth, { ...hearth, id: 'duplicate' }]);
        expect((await executeOsVoiceIntent(parseOsVoiceIntent('open Hearth'), d)).message).toContain('More than one');
        d.companies.mockResolvedValue([]);
        expect((await executeOsVoiceIntent(parseOsVoiceIntent('What needs review?', context), d)).success).toBe(false);
        expect(d.open).not.toHaveBeenCalled(); expect(d.ask).not.toHaveBeenCalled();
    });
    it.each(['Improve every casino review until it meets our quality standard', 'What work is running for each company?', 'Publish the new post', 'Open work and delete every job'])('routes substantive requests through Ask: %s', async text => {
        const d = deps(); const intent = parseOsVoiceIntent(text, context);
        expect(intent.type).toBe('ASK_NUCLEAS'); await executeOsVoiceIntent(intent, d);
        expect(d.ask).toHaveBeenCalledWith(text, hearth); expect(d.open).not.toHaveBeenCalled();
    });
    it('avoids model parsing and provider calls for OS commands', async () => {
        const fetch = vi.fn(); vi.stubGlobal('fetch', fetch);
        const result = await parseIntentWithContext('open work', context);
        expect(result).toMatchObject({ ok: true, source: 'rules', intent: { type: 'OS_NAVIGATE' } }); expect(fetch).not.toHaveBeenCalled();
    });
    it('acknowledges a saved correction without reporting an error or executing it again', async () => {
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({ step: { action: 'reply' }, say: 'Saved your navigation preference.' }) }));
        expect(await parseIntentWithContext('Remember subscribers means email contacts here', context)).toEqual({ ok: true, source: 'llm', intent: null, message: 'Saved your navigation preference.' });
    });
    it('global navigation remains usable when the previous company is unavailable', async () => {
        const d = deps(); d.companies.mockRejectedValue(Error('offline'));
        const intent = parseOsVoiceIntent('open companies', context);
        expect(intent.slots.companyId).toBeUndefined();
        expect(intent.slots.companyName).toBeUndefined();
        expect((await executeOsVoiceIntent(intent, d)).success).toBe(true);
        expect(d.companies).not.toHaveBeenCalled();
    });
});
