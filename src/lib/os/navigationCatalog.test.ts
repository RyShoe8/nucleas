import { executeOsVoiceIntent } from '@/lib/voice/osVoiceIntent';
import { describe, expect, it, vi, afterEach } from 'vitest';
import { navigationContext, navigationTargetError } from './navigationCatalog';
import { parseIntentWithContext } from '@/lib/voice/parseIntentApi';
import { parseVoiceReply } from '@/lib/voice/voiceCommand';

afterEach(() => vi.unstubAllGlobals());
describe('shared navigation reasoning contract', () => {
    it('only describes available screens and distinguishes documents from live data', () => {
        const context = navigationContext([{ id: 'company' }]);
        expect(context).toContain('email audience');
        expect(context).toContain('total contacts do not necessarily mean opted-in subscribers');
        expect(context).not.toContain('ai-budgets (');
        expect(navigationTargetError('company', 'analytics')).toContain('Unknown section');
        expect(navigationTargetError('company', 'overview')).toBeNull();
        expect(navigationTargetError('work', undefined, 'review')).toBeNull();
        expect(navigationTargetError('comms', 'overview')).toContain('Unknown section');
    });
    it('rejects invented destinations before execution', () => {
        expect(parseVoiceReply('{"action":"open_app","app":"company","section":"subscriber-report"}', {
            screen: { app: 'Office', headings: [], controls: [], openApps: [] }, apps: [{ id: 'company', title: 'Company' }],
        })).toContain('Unknown section');
    });
    it.each([
        ['Show our mailing audience for Frugal Gambler', { action: 'open_app', app: 'company', company: 'Frugal Gambler', section: 'overview' }, 'OS_NAVIGATE'],
        ['Take me to the approved brand writing guidance', { action: 'open_app', app: 'company', section: 'library' }, 'OS_NAVIGATE'],
        ['Why did acquisition decline?', { action: 'ask_nucleas', request: 'Why did acquisition decline?' }, 'ASK_NUCLEAS'],
    ])('typed request uses the shared model route: %s', async (input, step, type) => {
        const fetch = vi.fn(async () => ({ ok: true, json: async () => ({ step, say: '', done: true, risky: false }) }));
        vi.stubGlobal('fetch', fetch);
        const result = await parseIntentWithContext(input, { os: { moduleId: 'office' }, projectId: null, projectName: null, phase: null, view: { lens: 'os', pathname: '/os' }, referenceDate: '2026-12-04' });
        expect(fetch).toHaveBeenCalledWith('/api/os/voice/command', expect.anything());
        expect(result).toMatchObject({ ok: true, source: 'llm', intent: { type } });
    });
});

it.each(['contacts_total','sessions','adx_revenue','subscribers_active'])('preserves the model-selected %s target through parsing and company navigation', async metric => {
 const request = { screen: {app:'Office',headings:[],controls:[],openApps:[]}, apps:[{id:'company',title:'Company'}] };
 const reply = parseVoiceReply(JSON.stringify({action:'open_app',app:'company',company:'Frugal Gambler',metric}),request);
 expect(typeof reply).not.toBe('string');
 if(typeof reply === 'string' || reply.step.action !== 'open_app') throw Error('Invalid fixture');
 expect(reply.step).toMatchObject({section:'overview',view:'analytics',metric});
 const open=vi.fn();
 await executeOsVoiceIntent({type:'OS_NAVIGATE',confidence:1,rawTranscript:'Show the requested number',slots:{moduleId:'company',companyQuery:'Frugal Gambler',section:reply.step.section!,view:reply.step.view!,metric}}, {companies:async()=>[{id:'fg',name:'Frugal Gambler'}],open,ask:vi.fn()});
 expect(open).toHaveBeenCalledWith('company',expect.objectContaining({companyId:'fg',view:'analytics',metric}));
 expect(parseVoiceReply(JSON.stringify({action:'open_app',app:'company',metric:'invented_count'}),request)).toBe('Unknown analytics metric target.');
});
