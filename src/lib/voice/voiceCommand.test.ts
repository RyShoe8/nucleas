import { describe, expect, it } from 'vitest';
import { isRiskyControl, parseVoiceReply } from './voiceCommand';
import { buildVoiceUserPrompt } from './voiceCommandPrompt';

const request = {
    screen: { app: 'Work', appId: 'work', company: 'Frugal Gambler', headings: ['Work'], openApps: ['Comms'], controls: [{ id: 'c1', kind: 'field' as const, label: 'Find work', value: 'seo' }, { id: 'c2', kind: 'select' as const, label: 'Work view', options: ['Current & recent', 'Needs me'] }] },
    apps: [{ id: 'work', title: 'Work' }, { id: 'comms', title: 'Comms' }],
};

describe('parseVoiceReply', () => {
    it('validates an explicit navigation correction against known destinations', () => {
        expect(parseVoiceReply('{"action":"remember_navigation","company":"Frugal Gambler","phrase":"subscribers","section":"analytics","metric":"contacts_total","say":"Saving your preference"}', request)).toMatchObject({ step: { action: 'remember_navigation', phrase: 'subscribers', metric: 'contacts_total' } });
        expect(parseVoiceReply('{"action":"remember_navigation","phrase":"subscribers","section":"analytics","metric":"invented"}', request)).toContain('known company navigation');
    });
    it('reads fenced JSON and keeps known targets', () => {
        expect(parseVoiceReply('```json\n{"action":"choose","target":"c2","option":"Needs me","say":"Showing what needs you.","done":true}\n```', request))
            .toEqual({ step: { action: 'choose', target: 'c2', option: 'Needs me' }, say: 'Showing what needs you.', done: true, risky: false });
    });
    it('maps an app title to its id', () => {
        const r = parseVoiceReply('{"action":"open_app","app":"Comms","company":"Playbound","view":"Email","done":false}', request);
        expect(r).toMatchObject({ step: { action: 'open_app', app: 'comms', company: 'Playbound', view: 'email' }, done: false });
    });
    it('rejects invented targets and apps so another model can try', () => {
        expect(parseVoiceReply('{"action":"click","target":"c9"}', request)).toMatch(/Unknown target/);
        expect(parseVoiceReply('{"action":"open_app","app":"crm"}', request)).toMatch(/Unknown app/);
        expect(parseVoiceReply('not json', request)).toMatch(/not JSON/);
        expect(parseVoiceReply('{"action":"reply"}', request)).toMatch(/say/);
    });
    it('keeps a valid overview period only', () => {
        expect(parseVoiceReply('{"action":"open_app","app":"work","period":"28 days"}', request)).toMatchObject({ step: { period: '28' } });
        expect(parseVoiceReply('{"action":"open_app","app":"work","period":30}', request)).toMatchObject({ step: { action: 'open_app', app: 'work' } });
        expect(parseVoiceReply('{"action":"open_app","app":"work","period":30}', request)).not.toHaveProperty('step.period');
    });
    it('treats answers and Ask hand-offs as the last step', () => {
        expect(parseVoiceReply('{"action":"ask_nucleas","request":"How did SEO do?","done":false}', request)).toMatchObject({ done: true });
    });
});

describe('isRiskyControl', () => {
    it('flags short action buttons, not list rows that open an item', () => {
        expect(isRiskyControl('Send')).toBe(true);
        expect(isRiskyControl('Approve and publish')).toBe(true);
        expect(isRiskyControl('Delete')).toBe(true);
        expect(isRiskyControl('Posts')).toBe(false);
        expect(isRiskyControl('Find work')).toBe(false);
        expect(isRiskyControl('Publish weekly newsletter for Frugal Gambler · Needs review →')).toBe(false);
    });
});

describe('buildVoiceUserPrompt', () => {
    it('lists the screen, apps, companies and earlier steps', () => {
        const text = buildVoiceUserPrompt({ ...request, transcript: 'show what needs me', history: [{ action: 'open_app', detail: 'Open work', result: 'Opened.' }] }, ['Frugal Gambler', 'Playbound.club'], '2026-12-03');
        expect(text).toContain('Focused window: Work (work) · company: Frugal Gambler');
        expect(text).toContain('c1 field: Find work [value: seo]');
        expect(text).toContain('c2 select: Work view {options: Current & recent / Needs me}');
        expect(text).toContain('Companies: Frugal Gambler, Playbound.club');
        expect(text).toContain('1. open_app Open work -> Opened.');
        expect(text).toContain('Mode: window');
        expect(buildVoiceUserPrompt({ ...request, mode: 'background', transcript: 'x', history: [] }, [], '2026-12-03')).toContain('Mode: background');
    });
});
