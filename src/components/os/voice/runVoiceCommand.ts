import { observeAction } from '@/lib/voice/actionReceipt';
import { enabled } from '@/lib/voice/desktopActions';
import type { ParsedIntent } from '@/lib/voice/IntentParser';
import { parseOsVoiceIntent, type OsVoiceScope } from '@/lib/voice/osVoiceIntent';
import { MAX_VOICE_STEPS, describeStep, isRiskyControl, type VoiceApp, type VoiceCommandReply, type VoiceScreen, type VoiceStepRecord, type VoiceMode } from '@/lib/voice/voiceCommand';
import { chooseOption, pressControl, readScreen, screenRoot, surfaceIdentity, typeInto, type ScreenRead } from '@/lib/voice/readScreen';

export interface VoiceCommandUi {
    /** Ask the person before a step that changes something real. Resolves false when they decline. */
    confirm: (description: string) => Promise<boolean>;
    /** What is happening now, shown while the command runs. */
    progress: (message: string) => void;
    /** True once the person cancelled or started another command. */
    cancelled: () => boolean;
}

export interface VoiceCommandOutcome {
    success: boolean;
    message: string;
    /** Read the message aloud: an answer or a question back, not a routine "Opened Work". */
    speak?: boolean;
}

export interface VoiceCommandDeps {
    controlWindows?: (text:string) => Promise<string|null>;
    scope: () => OsVoiceScope;
    apps: () => VoiceApp[];
    appTitle: (moduleId: string | undefined) => string;
    openApps: () => string[];
    /** Runs OS_NAVIGATE and ASK_NUCLEAS intents (company lookup, permissions, opening windows). */
    execute: (intent: ParsedIntent) => Promise<{ success: boolean; message: string }>;
    /** Opening an app moves to another window (the desktop app), so later steps cannot read it from here. */
    opensElsewhere: boolean;
    /** Where the person is talking from; background means no window is on screen. Defaults to window, or ask in Ask Nucleas. */
    mode?: () => VoiceMode;
    fetch?: typeof fetch;
    read?: () => ScreenRead;
    settle?: () => Promise<void>;
}

const SEARCH_FIELD = /\b(search|find|filter)\b/i;
const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

function localToday(): string {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Whether a step must be confirmed: the model says so, or the control's own words say it changes something. */
export function stepIsRisky(reply: VoiceCommandReply, screen: VoiceScreen): boolean {
    if (reply.risky) return true;
    const step = reply.step;
    const label = 'target' in step ? screen.controls.find(c => c.id === step.target)?.label ?? '' : '';
    if (reply.step.action === 'click') return isRiskyControl(label);
    // Enter in a message box sends it; Enter in a search box only searches.
    if (reply.step.action === 'type' && reply.step.submit) return !SEARCH_FIELD.test(label);
    return false;
}

/**
 * Runs one spoken command. Plain "open X" commands go straight to navigation. Everything else reads the
 * screen, asks the server for the next step, runs it, and repeats (up to MAX_VOICE_STEPS) until done.
 */
export async function runVoiceCommand(text: string, ui: VoiceCommandUi, deps: VoiceCommandDeps): Promise<VoiceCommandOutcome> {
    const controlled = await deps.controlWindows?.(text);
    if (controlled) return {success:true,message:controlled};
    const scope = deps.scope();
    if(scope.moduleId==='tools'&&typeof window!=='undefined'&&/\b(ad manager|gam|line item|ad unit|insertion order|pricing rule)\b/i.test(text)&&!/^\s*(open|close|hide|minimi[sz]e|maximi[sz]e)\b/i.test(text)){
        const event=new CustomEvent('nucleas:gam-question',{cancelable:true,detail:text});
        if(!window.dispatchEvent(event))return {success:true,message:'Sent to Ad Manager. Changes require review.'};
    }
    const quick = parseOsVoiceIntent(text, { os: scope, projectId: null, projectName: null, phase: null, view: { lens: 'os', pathname: '/os' }, referenceDate: localToday() });
    if (quick.type === 'OS_NAVIGATE') {
        const result = await deps.execute(quick).catch(() => null);
        // A miss (no company by that name, say) is not the end: the AI step reads what was meant.
        if (result?.success) return result;
        if (ui.cancelled()) return { success: false, message: 'Cancelled.' };
    }

    const history: VoiceStepRecord[] = [];
    const attempted = new Set<string>();
    const post = deps.fetch ?? fetch;
    for (let round = 0; round < MAX_VOICE_STEPS; round++) {
        const current = deps.scope();
        const mode: VoiceMode = deps.mode?.() ?? (current.moduleId === 'assistant' ? 'ask' : 'window');
        // The background voice page is never seen: its own controls are not the person's screen.
        const read = mode === 'background' ? { headings: [], controls: [], elements: new Map<string, HTMLElement>(), dialog: false } : (deps.read ?? readScreen)();
        // Keep full field contents local. Never overwrite a human edit while a model is thinking.
        const localValues=new Map<HTMLElement,string>();
        if(!deps.read)for(const el of read.elements.values()){
            if(el instanceof HTMLTextAreaElement||el instanceof HTMLInputElement)localValues.set(el,el.value);
        }
        const screen: VoiceScreen = {
            ...(mode === 'background' ? { app: 'Nothing on screen' } : { app: deps.appTitle(current.moduleId), appId: current.moduleId, company: current.companyName || undefined, section: current.section || undefined }),
            ...('context' in read?{context:read.context,focused:read.focused}:{}),
            headings: read.headings, controls: read.controls, openApps: deps.openApps(), dialog: read.dialog || undefined,
        };
        ui.progress(round === 0 ? 'Working out what to do…' : 'Next step…');
        let reply: VoiceCommandReply | null = null;
        let failure = 'No AI model could read that command right now.';
        try {
            const response = await post('/api/os/voice/command', {
                signal: AbortSignal.timeout(30000), method: 'POST', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ transcript: text, mode, today: localToday(), screen, apps: deps.apps(), history }),
            });
            const body = await response.json().catch(() => ({}));
            if (response.ok) reply = body as VoiceCommandReply; else failure = body.error || failure;
        } catch { failure = 'Could not reach Nucleas. Check your connection and try again.'; }
        if (ui.cancelled()) return { success: false, message: 'Cancelled.' };
        const stillHere=()=>{
            const live=deps.scope();
            return live.companyId===current.companyId&&live.moduleId===current.moduleId&&live.section===current.section&&
                (!('identity' in read)||read.identity===undefined||surfaceIdentity(screenRoot().root)===read.identity);
        };
        if(!stillHere())return {success:false,message:'The current item or view changed. Ask again in the intended view.'};
        if (!reply) {
            // Without the AI step the request still reaches Ask Nucleas, as voice did before.
            if (!history.length) {
                const sent = await deps.execute({ type: 'ASK_NUCLEAS', confidence: 1, rawTranscript: text, slots: { text, ...(scope.companyId ? { companyId: scope.companyId, companyName: scope.companyName ?? '' } : {}) } });
                return sent.success ? { success: true, message: `${failure} Sent it to Ask Nucleas instead.` } : sent;
            }
            return { success: false, message: failure };
        }

        const { step } = reply;
        if (step.action === 'reply') return { success: true, message: reply.say, speak: true };
        if (step.action === 'done') return { success: true, message: reply.say || history.at(-1)?.result || 'Done.' };
        const description = describeStep(step, screen);
        // This action is saved by the authenticated command endpoint, never by arbitrary renderer IPC.
        if (step.action === 'remember_navigation') return { success: false, message: 'This preference could not be confirmed. Save it in Analytics → Teach Nucleas.' };
        const risky=stepIsRisky(reply,screen);
        const key=[current.moduleId,current.companyId,current.section,description].join('|');
        if(risky && attempted.has(key))return {success:false,message:'Check the last action before retrying. I did not repeat it.'};
        if (risky) {
            const yes = await ui.confirm(reply.say ? `${description}. ${reply.say}` : description);
            if (!yes || ui.cancelled()) return { success: false, message: 'Cancelled. Nothing was changed.' };
        }
        ui.progress(reply.say || description);

        if(!stillHere())
            return {success:false,message:'The active view changed. Ask again in the intended window.'};
        if(risky)attempted.add(key);
        let result: string;
        try {
            if (step.action === 'open_app' || step.action === 'ask_nucleas') {
                const company: Record<string, string> = step.company ? { companyQuery: step.company } : current.companyId && mode !== 'background' ? { companyId: current.companyId, companyName: current.companyName ?? '' } : {};
                const intent: ParsedIntent = step.action === 'open_app'
                    ? { type: 'OS_NAVIGATE', confidence: 1, rawTranscript: text, slots: { moduleId: step.app, ...company, ...(step.section ? { section: step.section } : {}), ...(step.view ? { view: step.view } : {}), ...(step.period ? { period: step.period } : {}), ...(step.metric ? { metric: step.metric } : {}) } }
                    : { type: 'ASK_NUCLEAS', confidence: 1, rawTranscript: text, slots: { text: step.request, ...company } };
                const outcome = await deps.execute(intent);
                if (!outcome.success) return outcome;
                result = outcome.message;
                if (step.action === 'ask_nucleas' || deps.opensElsewhere) return { success: true, message: reply.say || result };
            } else {
                const el = read.elements.get(step.target);
                if (!el?.isConnected) throw Error('That control is no longer on screen.');
                if(!deps.read){
                    const fresh=readScreen();
                    const old=read.controls.find(c=>c.id===step.target);
                    const index=fresh.controls.find(c=>fresh.elements.get(c.id)===el);
                    if([...localValues].some(([field,value])=>field.isConnected&&'value' in field&&field.value!==value)||!index||!old||!screenRoot().root.contains(el)||old.label!==index.label||old.kind!==index.kind||old.value!==index.value)
                        return {success:false,message:'That control changed while I was working. Check the current view.'};
                }
                const expanded=!deps.read?el.getAttribute('aria-expanded'):null;
                result='Control activated';
                const receipt=observeAction(()=>{
                    if (step.action === 'click') {pressControl(el);result='pressed '+description;}
                    else if(step.action==='type'){typeInto(el,step.text,Boolean(step.submit));result='typed';}
                    else result='chose '+chooseOption(el,step.option);
                });
                if(receipt)return await receipt;
                if(!deps.read&&(step.action==='click'||(step.action==='type'&&step.submit))){
                    // A click or an Enter key is not proof that the destination accepted a write.
                    if(risky)return {success:true,message:'Requested the action. Check the result in the window before repeating it.'};
                    if(enabled('verification')){
                        const before=JSON.stringify([read.dialog,read.headings,read.controls]);
                        let changed=false;
                        for(let poll=0;poll<10&&!changed;poll++){
                            await wait(150);
                            if(ui.cancelled())return {success:false,message:'Cancelled.'};
                            const now=readScreen();
                            changed=!el.isConnected||document.hidden||el.getAttribute('aria-expanded')!==expanded||before!==JSON.stringify([now.dialog,now.headings,now.controls]);
                        }
                        if(!changed)return {success:false,message:'No visible change. I stopped before repeating the action.'};
                    }
                }
                if(enabled('verification') && (step.action==='choose'||(step.action==='type'&&!step.submit))){
                    await (deps.settle?.()??wait(120));
                    const actual=el instanceof HTMLSelectElement ? 'chose '+el.selectedOptions[0]?.text.trim() : 'value' in el ? el.value : el.textContent;
                    if(!el.isConnected||actual!==(step.action==='type'?step.text:result))return {success:false,message:'The field did not retain the requested change. Check it before continuing.'};
                }
            }
        } catch (error) {
            result = `failed: ${error instanceof Error ? error.message : 'unknown error'}`;
            if (round === MAX_VOICE_STEPS - 1) return { success: false, message: `Could not finish: ${result.slice(8)}` };
        }
        history.push({ action: step.action, detail: description, result });
        if (reply.done && !result.startsWith('failed')) return { success: true, message: reply.say || description };
        // Give the window time to show what the step opened before reading it again.
        await (deps.settle?.() ?? wait(700));
        if (ui.cancelled()) return { success: false, message: 'Cancelled.' };
    }
    return { success: false, message: `Stopped after ${MAX_VOICE_STEPS} steps. Say what to do next.` };
}
