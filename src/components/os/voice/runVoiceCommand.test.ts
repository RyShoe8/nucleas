import { describe, expect, it, vi } from 'vitest';
import { runVoiceCommand, stepIsRisky, type VoiceCommandDeps, type VoiceCommandUi } from './runVoiceCommand';
import type { ScreenRead } from '@/lib/voice/readScreen';
import type { VoiceCommandReply } from '@/lib/voice/voiceCommand';

function element() {
    return { isConnected: true, scrollIntoView: vi.fn(), focus: vi.fn(), click: vi.fn() } as unknown as HTMLElement & { click: ReturnType<typeof vi.fn> };
}

function setup(replies: (Partial<VoiceCommandReply> & { step: VoiceCommandReply['step'] })[], options: { confirm?: boolean; opensElsewhere?: boolean } = {}) {
    const send = element(), row = element();
    const read = (): ScreenRead => ({
        headings: ['Comms'], dialog: false,
        controls: [{ id: 'c1', kind: 'button', label: 'Send' }, { id: 'c2', kind: 'button', label: 'Weekly newsletter for subscribers · Needs review' }],
        elements: new Map<string, HTMLElement>([['c1', send], ['c2', row]]),
    });
    const bodies: { history: unknown[] }[] = [];
    let call = 0;
    const fetchMock = vi.fn(async (_url: string, init: { body: string }) => {
        bodies.push(JSON.parse(init.body));
        const reply = replies[call++];
        return { ok: Boolean(reply), json: async () => (reply ? { say: '', done: true, risky: false, ...reply } : { error: 'No model.' }) };
    });
    // Like the real one: a company name nobody has is a miss.
    const execute = vi.fn(async (intent: { slots: Record<string, string> }) => intent.slots.companyQuery && intent.slots.companyQuery !== 'Playbound' ? { success: false, message: 'That company is unavailable.' } : { success: true, message: 'Opened.' });
    const ui: VoiceCommandUi = { confirm: vi.fn(async () => options.confirm ?? true), progress: vi.fn(), cancelled: () => false };
    const deps: VoiceCommandDeps = {
        scope: () => ({ moduleId: 'comms', companyId: 'fg', companyName: 'Frugal Gambler' }),
        apps: () => [{ id: 'work', title: 'Work' }, { id: 'comms', title: 'Comms' }],
        appTitle: () => 'Comms', openApps: () => [], execute, opensElsewhere: options.opensElsewhere ?? false,
        fetch: fetchMock as unknown as typeof fetch, read, settle: async () => {},
    };
    return { deps, ui, send, row, execute, fetchMock, bodies };
}

describe('runVoiceCommand', () => {
    it('opens a known workspace without calling the AI step', async () => {
        const t = setup([]);
        const result = await runVoiceCommand('open needs you', t.ui, t.deps);
        expect(result.success).toBe(true);
        expect(t.execute).toHaveBeenCalledWith(expect.objectContaining({ type: 'OS_NAVIGATE', slots: expect.objectContaining({ moduleId: 'work', view: 'review' }) }));
        expect(t.fetchMock).not.toHaveBeenCalled();
    });

    it('clicks a list row on screen without asking', async () => {
        const t = setup([{ step: { action: 'click', target: 'c2' }, say: 'Opening the newsletter.' }]);
        const result = await runVoiceCommand('open the newsletter one', t.ui, t.deps);
        expect(t.row.click).toHaveBeenCalled();
        expect(t.ui.confirm).not.toHaveBeenCalled();
        expect(result).toEqual({ success: true, message: 'Opening the newsletter.' });
    });

    it('asks before pressing Send and changes nothing when declined', async () => {
        const t = setup([{ step: { action: 'click', target: 'c1' } }], { confirm: false });
        const result = await runVoiceCommand('send it', t.ui, t.deps);
        expect(t.ui.confirm).toHaveBeenCalled();
        expect(t.send.click).not.toHaveBeenCalled();
        expect(result.success).toBe(false);
    });

    it('runs several steps, sending what was done each time', async () => {
        const t = setup([
            { step: { action: 'open_app', app: 'work', view: 'review' }, done: false, say: 'Opening Needs you.' },
            { step: { action: 'click', target: 'c2' }, done: true, say: 'Opened it.' },
        ]);
        const result = await runVoiceCommand('show what needs me and open the newsletter', t.ui, t.deps);
        expect(t.execute).toHaveBeenCalledWith(expect.objectContaining({ type: 'OS_NAVIGATE', slots: expect.objectContaining({ moduleId: 'work', view: 'review', companyId: 'fg' }) }));
        expect(t.bodies[1].history).toHaveLength(1);
        expect(t.row.click).toHaveBeenCalled();
        expect(result.message).toBe('Opened it.');
    });

    it('stops after opening an app in another desktop window', async () => {
        const t = setup([{ step: { action: 'open_app', app: 'work' }, done: false, say: 'Opening Work.' }], { opensElsewhere: true });
        const result = await runVoiceCommand('take me to work then find backlinks', t.ui, t.deps);
        expect(t.fetchMock).toHaveBeenCalledTimes(1);
        expect(result.success).toBe(true);
    });

    it('speaks a reply back', async () => {
        const t = setup([{ step: { action: 'reply' }, say: 'Which company?' }]);
        expect(await runVoiceCommand('show the numbers', t.ui, t.deps)).toEqual({ success: true, message: 'Which company?', speak: true });
    });

    it('falls back to Ask Nucleas when no model can read the command', async () => {
        const t = setup([]);
        const result = await runVoiceCommand('how did traffic do last week', t.ui, t.deps);
        expect(t.execute).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'ASK_NUCLEAS', slots: expect.objectContaining({ text: 'how did traffic do last week', companyId: 'fg' }) }));
        expect(result.success).toBe(true);
    });
});

describe('voice modes', () => {
    it('sends no screen in the background and opens a company to the section that shows the answer', async () => {
        const t = setup([{ step: { action: 'open_app', app: 'company', company: "Dwight's Gutters", section: 'overview', period: '28' }, say: "Opening Dwight's Gutters overview." }], { opensElsewhere: true });
        t.deps.mode = () => 'background';
        t.deps.apps = () => [{ id: 'company', title: 'Company' }];
        t.execute.mockImplementation(async () => ({ success: true, message: 'Opened.' }));
        const result = await runVoiceCommand("show me the search impressions for Dwight's Gutters", t.ui, t.deps);
        const sent = t.bodies[0] as unknown as { mode: string; screen: { controls: unknown[]; app: string; company?: string } };
        expect(sent.mode).toBe('background');
        expect(sent.screen.controls).toEqual([]);
        expect(sent.screen.company).toBeUndefined();
        expect(t.execute).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'OS_NAVIGATE', slots: { moduleId: 'company', companyQuery: "Dwight's Gutters", section: 'overview', period: '28' } }));
        expect(result).toEqual({ success: true, message: "Opening Dwight's Gutters overview." });
    });

    it('tells the AI step when Ask Nucleas is the focused window', async () => {
        const t = setup([{ step: { action: 'reply' }, say: 'Which company?' }]);
        t.deps.scope = () => ({ moduleId: 'assistant' });
        await runVoiceCommand('show the numbers', t.ui, t.deps);
        expect((t.bodies[0] as unknown as { mode: string }).mode).toBe('ask');
    });
});

describe('stepIsRisky', () => {
    const screen = { app: 'Comms', headings: [], openApps: [], controls: [{ id: 'c1', kind: 'field' as const, label: 'Search messages' }, { id: 'c2', kind: 'field' as const, label: 'Reply' }] };
    const reply = (step: VoiceCommandReply['step'], risky = false): VoiceCommandReply => ({ step, say: '', done: true, risky });
    it('lets search run but confirms sending a message', () => {
        expect(stepIsRisky(reply({ action: 'type', target: 'c1', text: 'refund', submit: true }), screen)).toBe(false);
        expect(stepIsRisky(reply({ action: 'type', target: 'c2', text: 'Thanks!', submit: true }), screen)).toBe(true);
        expect(stepIsRisky(reply({ action: 'type', target: 'c2', text: 'Thanks!' }), screen)).toBe(false);
        expect(stepIsRisky(reply({ action: 'open_app', app: 'work' }, true), screen)).toBe(true);
    });
});

it('never clicks after confirmation if the active company changed',async()=>{
    const t=setup([{step:{action:'click',target:'c1'},done:true}]);
    t.ui.confirm=async()=>{t.deps.scope=()=>({moduleId:'comms',companyId:'other'});return true};
    expect((await runVoiceCommand('send this',t.ui,t.deps)).success).toBe(false);
    expect(t.send.click).not.toHaveBeenCalled();
});
it('blocks a repeated submission in the same command',async()=>{
    const t=setup([{step:{action:'click',target:'c1'},done:false},{step:{action:'click',target:'c1'},done:true}],{confirm:true});
    const result=await runVoiceCommand('send this',t.ui,t.deps);
    expect(result.success).toBe(false);
    expect(t.send.click).toHaveBeenCalledTimes(1);
});
