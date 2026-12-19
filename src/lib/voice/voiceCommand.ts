import { navigationTargetError, NAVIGATION_METRICS } from '@/lib/os/navigationCatalog';
/**
 * Context-aware voice commands. The client reads what is on screen (the focused window and the controls a
 * person could use there), the server asks the AI engine for the one next step, and the client runs it.
 * Steps that send, publish, approve, delete or pay are confirmed by the person first. Shared by both sides.
 */

/** One control a person could use in the focused window: a button, link, tab, field or dropdown. */
export interface ScreenControl {
    id: string;
    kind: 'button' | 'link' | 'tab' | 'field' | 'select' | 'toggle';
    label: string;
    /** Current text in a field, or the chosen option of a dropdown. */
    value?: string;
    options?: string[];
}

export interface VoiceScreen {
    focused?:string;
    context?:string;
    /** The focused app, e.g. "Work" or "Company". */
    app: string;
    appId?: string;
    company?: string;
    section?: string;
    /** Headings on screen, top to bottom: tells the model which page of the app is showing. */
    headings: string[];
    controls: ScreenControl[];
    /** Other open apps. */
    openApps: string[];
    /** A dialog is open on top of the window; only its controls are listed. */
    dialog?: boolean;
}

export interface VoiceApp {
    id: string;
    title: string;
}

export interface VoiceStepRecord {
    action: string;
    detail: string;
    result: string;
}

/**
 * Where the person is talking from. window: an app is on screen, so act there or move to where the answer is.
 * ask: the Ask Nucleas window is focused, so choose between answering there and showing it in an app.
 * background: nothing is on screen (wake word or the desktop bar), so every result is shown by opening an app.
 */
export type VoiceMode = 'window' | 'ask' | 'background';

export interface VoiceCommandRequest {
    transcript: string;
    mode?: VoiceMode;
    screen: VoiceScreen;
    apps: VoiceApp[];
    /** Steps already run for this command, so a multi-step request continues where it left off. */
    history: VoiceStepRecord[];
}

export type VoiceStep =
    | { action: 'open_app'; app: string; company?: string; section?: string; view?: string; period?: string; metric?: string }
    | { action: 'click'; target: string }
    | { action: 'type'; target: string; text: string; submit?: boolean }
    | { action: 'choose'; target: string; option: string }
    | { action: 'ask_nucleas'; request: string; company?: string }
    | { action: 'remember_navigation'; phrase: string; section: string; metric?: string; company?: string }
    | { action: 'reply' }
    | { action: 'done' };

export interface VoiceCommandReply {
    step: VoiceStep;
    /** A short sentence for the person: what is happening, the answer, or the question back. */
    say: string;
    /** True when this step finishes the request; false when the screen must be read again for another step. */
    done: boolean;
    /** The model thinks this step changes something outside the screen and wants the person to confirm. */
    risky: boolean;
}

export const VOICE_ACTIONS = ['open_app', 'click', 'type', 'choose', 'ask_nucleas', 'remember_navigation', 'reply', 'done'] as const;

/** Most steps a single spoken request may take. */
export const MAX_VOICE_STEPS = 4;

const str = (v: unknown, max = 2000) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined);

function stripFence(text: string): string {
    const t = text.trim();
    const fence = /```(?:json)?\s*([\s\S]*?)```/i.exec(t);
    if (fence) return fence[1].trim();
    const start = t.indexOf('{'), end = t.lastIndexOf('}');
    return start >= 0 && end > start ? t.slice(start, end + 1) : t;
}

/**
 * Reads the model's JSON into a step. Returns an error string when it is unusable, so the engine can try
 * another model. Targets must be controls that were on screen; apps must be apps the person can open.
 */
export function parseVoiceReply(text: string, request: Pick<VoiceCommandRequest, 'screen' | 'apps'>): VoiceCommandReply | string {
    let raw: unknown;
    try { raw = JSON.parse(stripFence(text)); } catch { return 'The reply was not JSON.'; }
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return 'The reply was not a JSON object.';
    const o = raw as Record<string, unknown>;
    const action = str(o.action)?.toLowerCase();
    const say = str(o.say, 300) ?? '';
    const done = o.done !== false;
    const risky = o.risky === true;
    const ids = new Set(request.screen.controls.map(c => c.id));
    const target = str(o.target);
    const needTarget = () => (target && ids.has(target) ? null : `Unknown target "${target ?? ''}".`);
    let step: VoiceStep;
    switch (action) {
        case 'remember_navigation': {
            const phrase = str(o.phrase, 300), section = str(o.section, 60), metric = str(o.metric, 80);
            if (!phrase || !section || navigationTargetError('company', section) || metric && (section !== 'analytics' || !NAVIGATION_METRICS.some(m => m.key === metric))) return 'Choose a known company navigation destination for this correction.';
            step = { action, phrase, section, ...(metric ? { metric } : {}), company: str(o.company, 200) };
            break;
        }
        case 'open_app': {
            const wanted = str(o.app)?.toLowerCase();
            const app = request.apps.find(a => a.id.toLowerCase() === wanted || a.title.toLowerCase() === wanted);
            if (!app) return `Unknown app "${wanted ?? ''}".`;
            const invalidTarget = navigationTargetError(app.id, str(o.section, 60)?.toLowerCase(), str(o.view, 60)?.toLowerCase());
            if (invalidTarget) return invalidTarget;
            const metric = str(o.metric, 80);
            if (metric && (app.id !== 'company' || !NAVIGATION_METRICS.some(m => m.key === metric))) return 'Unknown analytics metric target.';
            const period = String(o.period ?? '').replace(/\D/g, '');
            step = { action, app: app.id, ...(metric ? { metric } : {}), company: str(o.company, 200), section: str(o.section, 60)?.toLowerCase(), view: str(o.view, 60)?.toLowerCase(), ...(['7', '14', '28', '90'].includes(period) ? { period } : {}) };
            if (metric || (app.id === 'company' && step.view === 'analytics')) { step.section = 'analytics'; step.view = 'analytics'; }
            break;
        }
        case 'click': { const bad = needTarget(); if (bad) return bad; step = { action, target: target! }; break; }
        case 'type': {
            const bad = needTarget(); if (bad) return bad;
            const value = typeof o.text === 'string' ? o.text.slice(0, 5000) : undefined;
            if (value === undefined) return 'type needs text.';
            step = { action, target: target!, text: value, submit: o.submit === true };
            break;
        }
        case 'choose': {
            const bad = needTarget(); if (bad) return bad;
            const option = str(o.option, 200);
            if (!option) return 'choose needs an option.';
            step = { action, target: target!, option };
            break;
        }
        case 'ask_nucleas': {
            const req = str(o.request, 4000);
            if (!req) return 'ask_nucleas needs a request.';
            step = { action, request: req, company: str(o.company, 200) };
            break;
        }
        case 'reply': if (!say) return 'reply needs say.'; step = { action }; break;
        case 'done': step = { action }; break;
        default: return `Unknown action "${action ?? ''}".`;
    }
    return { step, say, done: step.action === 'reply' || step.action === 'done' || step.action === 'ask_nucleas' ? true : done, risky };
}

/** Words on a control that mean pressing it changes something real: these always ask the person first. */
const RISKY_WORDS = /\b(done|add it for me|prepare team assignments|prepare ready assignments|close plan|save|send|publish|post|approve|accept|reject|decline|delete|remove|archive|discard|dismiss|pay|purchase|buy|checkout|subscribe|unsubscribe|merge|deploy|ship|release|submit|confirm|disconnect|revoke|cancel (?:subscription|plan|work)|pause|resume|run now|retry|reset|transfer|refund|invite|grant|sign out|log out)\b/i;

/** Short labels only: a long label is a list row ("Publish weekly newsletter · Needs review") that opens the item. */
export function isRiskyControl(label: string): boolean {
    return label.trim().split(/\s+/).length <= 6 && RISKY_WORDS.test(label);
}

/** One line a person can read: what this step does. */
export function describeStep(step: VoiceStep, screen: VoiceScreen): string {
    const label = (id: string) => screen.controls.find(c => c.id === id)?.label ?? 'that control';
    switch (step.action) {
        case 'open_app': return `Open ${[step.company, step.app, step.section ?? step.view].filter(Boolean).join(' · ')}`;
        case 'click': return `Press “${label(step.target)}”`;
        case 'type': return `Type “${step.text.length > 80 ? step.text.slice(0, 77) + '…' : step.text}” in ${label(step.target)}${step.submit ? ' and submit' : ''}`;
        case 'choose': return `Choose “${step.option}” in ${label(step.target)}`;
        case 'ask_nucleas': return `Ask Nucleas: ${step.request}`;
        default: return '';
    }
}
