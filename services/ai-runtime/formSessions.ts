import { prepareRemoteSelect } from './remoteSelect';
import { operatorFrame } from './operatorFrame';
import { randomUUID } from 'node:crypto';
import { humanInputSchema } from '../../src/lib/submissions/humanInput';
import { formDecisionSchema, type FormDecision, type FormObservation, type GuidedSubmissionReply } from '../../src/lib/submissions/formAgent';
import { publicSubmissionSchema } from '../../src/lib/submissions/publicForm';
import { submitPublicListing, type FormPage } from './publicSubmission';
import { FORM_TIMING } from '../../src/lib/submissions/timing';
import { accountSecretSchema, type AccountSecret } from '../../src/lib/submissions/accountFlow';

type Session = { observedPage?: FormPage; origin: string; takeover?: boolean; id: string; revision: number; expiresAt: number; reply: GuidedSubmissionReply; pending?: (decision: FormDecision) => void; accountSecret?: AccountSecret; cancelled?: boolean; wake: Set<() => void>; timer?: ReturnType<typeof setTimeout>; human?: { page: FormPage; finish: (resume: boolean) => void; since: number }; handoffs?: number; firstHandoffAt?: number; inputBusy?: boolean };
const sessions = new Map<string, Session>();
function notify(session: Session) { for (const wake of session.wake) wake(); session.wake.clear(); }
function pause(session: Session, observation: FormObservation): Promise<FormDecision> {
    if (session.cancelled) return Promise.resolve({ action: 'handoff', reason: 'Nucleas cancelled this browser session.' });
    session.reply = { state: 'waiting', sessionId: session.id, revision: ++session.revision, observation };
    return new Promise(resolve => {
        const timer = setTimeout(() => { session.pending = undefined; resolve({ action: 'handoff', reason: 'The form planner did not respond before the browser session expired.' }); }, Math.max(1, Math.min(FORM_TIMING.plannerLeaseMs, session.expiresAt - Date.now())));
        timer.unref();
        session.pending = decision => { clearTimeout(timer); session.pending = undefined; resolve(decision); };
        notify(session);
    });
}
async function snapshot(session: Session): Promise<GuidedSubmissionReply> {
    if (session.reply.state !== 'running') return session.reply;
    await new Promise<void>(resolve => {
        const done = () => { clearTimeout(timer); session.wake.delete(done); resolve(); };
        const timer = setTimeout(done, 25_000);
        session.wake.add(done);
    });
    return session.reply;
}
/** The web runtime owns model credentials; this short-lived browser session only accepts bounded decisions. */
export async function startFormSession(raw: unknown, options: Parameters<typeof submitPublicListing>[1] = {}): Promise<GuidedSubmissionReply> {
    const input = publicSubmissionSchema.parse(raw);
    if ([...sessions.values()].filter(s => s.reply.state !== 'finished' || s.human).length >= 3) throw Error('All form browsers are busy. Try again shortly.');
    const id = randomUUID();
    const session: Session = { id, origin: new URL(input.url).origin, revision: 0, expiresAt: Date.now() + FORM_TIMING.sessionMs, reply: { state: 'running', sessionId: id, revision: 0 }, wake: new Set() };
    sessions.set(id, session);
    void submitPublicListing(input, { ...options, onPage: page => { session.observedPage = page; }, decide: observation => pause(session, observation), takeAccountSecret: () => { const secret = session.accountSecret; session.accountSecret = undefined; return secret; }, humanHandoff: async (page, receipt) => {
        session.firstHandoffAt ??= Date.now();
        if (session.cancelled || Date.now() >= session.firstHandoffAt + HUMAN_SESSION_MAX_MS) return false;
        session.handoffs = (session.handoffs ?? 0) + 1;
        session.takeover = false;
        session.expiresAt = Math.min(Date.now() + IDLE_MS, session.firstHandoffAt + HUMAN_SESSION_MAX_MS);
        session.reply = { state: 'finished', result: { ...receipt, handoffCount: session.handoffs, handoff: { sessionId: id, revision: ++session.revision, expiresAt: new Date(session.expiresAt).toISOString() }, ...(receipt.stop ? { stop: { ...receipt.stop, browserSession: 'paused', nextAction: 'Open the retained browser, complete the required step, then Continue automation.' } } : {}) } };
        return new Promise<boolean>(resolve => {
            // Expiry moves forward while a person is actively driving the live view (see touchHumanSession).
            const timer = setInterval(() => { if (session.expiresAt <= Date.now()) finish(false); }, 5_000); timer.unref();
            const finish = (resume: boolean) => { clearInterval(timer); session.human = undefined; resolve(resume); };
            session.human = { page, finish, since: Date.now() }; notify(session);
        });
    } })
        .catch(() => ({ status: 'uncertain' as const, url: input.url, message: 'The browser session ended unexpectedly. Check the destination before retrying.' }))
        .then(result => {
            session.accountSecret = undefined; session.observedPage = undefined;
            session.reply = { state: 'finished', result: { ...result, handoffCount: session.handoffs ?? 0 } }; notify(session);
            session.timer = setTimeout(() => sessions.delete(id), 60_000); session.timer.unref();
        });
    return snapshot(session);
}
export async function inspectOperatorSession(id:string, revision:number) {
    const s=sessions.get(id);
    if (!s || s.cancelled || s.takeover || s.human || s.inputBusy || !s.pending || !s.observedPage ||
        s.expiresAt<=Date.now() || s.revision!==revision || s.reply.state!=='waiting') return null;
    const reply=s.reply;
    const frame=await operatorFrame(s.observedPage,reply.observation);
    return s.reply===reply && !s.takeover && !s.cancelled && s.expiresAt>Date.now() ? frame : null;
}
export async function advanceFormSession(input: { sessionId: string; revision?: number; decision?: unknown; accountSecret?: unknown; cancel?: boolean; resume?: boolean; frameKey?:string }): Promise<GuidedSubmissionReply> {
    const session = sessions.get(input.sessionId);
    if (!session) throw Error('The form browser expired. Check the destination before retrying.');
    if (input.resume) {
        if (!session.human || session.expiresAt <= Date.now() || input.revision !== session.revision || session.inputBusy) throw Error('The handoff expired, changed, or is processing input. Refresh before continuing.');
        session.expiresAt = Date.now() + FORM_TIMING.sessionMs;
        session.reply = { state: 'running', sessionId: session.id, revision: ++session.revision };
        session.human.finish(true);
        return snapshot(session);
    }
    if (input.cancel) {
        session.accountSecret = undefined;
        session.cancelled = true;
        session.human?.finish(false);
        if (session.reply.state === 'waiting') session.reply = { state: 'running', sessionId: session.id, revision: session.revision };
        session.pending?.({ action: 'handoff', reason: 'Nucleas stopped this browser session before another action.' });
        return snapshot(session);
    }
    if (input.decision !== undefined) {
        let decision = formDecisionSchema.parse(input.decision);
        if(decision.action==='prefill'&&!input.frameKey)decision={action:'handoff',reason:'This field needs a fresh visual check.'};
        if(input.frameKey) {
            const frame=await inspectOperatorSession(input.sessionId,input.revision??-1).catch(()=>null);
            if(!frame || frame.fingerprint!==input.frameKey || (decision.action!=='inspect' && decision.action!=='prefill') ||
                !frame.targets.includes(decision.form+'-'+decision.field) || (decision.action==='inspect' && (decision.search || decision.source!==undefined)))
                decision={action:'handoff',reason:'The observed control changed. Check the current page before continuing.'};
        }
        // A retried response cannot repeat a write. Return the latest snapshot instead.
        if (session.reply.state === 'waiting' && input.revision === session.revision && session.pending) {
            if (input.accountSecret !== undefined && ['account', 'verify_account'].includes(decision.action)) session.accountSecret = accountSecretSchema.parse(input.accountSecret);
            session.reply = { state: 'running', sessionId: session.id, revision: session.revision };
            if (session.takeover) {
                session.accountSecret = undefined;
                session.pending({action:'handoff', reason:'A team member requested control of this browser.'});
            } else session.pending(decision);
        }
    }
    return snapshot(session);
}

/** Human-only remote view of the retained page. No CDP endpoint or cookies leave the worker. */
export async function interactFormSession(id: string, revision: number, input?: unknown) {
    const session = sessions.get(id);
    if (!session?.human || revision !== session.revision || session.expiresAt <= Date.now() || session.inputBusy) throw Error('The retained browser is unavailable. Refresh this work; do not start another submission automatically.');
    session.inputBusy = true;
    try {
        const page = session.human.page;
        const viewport = await page.evaluate<{ width: number; height: number }>('({width:innerWidth,height:innerHeight})');
        if (input) {
            const parsed = humanInputSchema.parse(input);
            if (parsed.type === 'click') {
                const x=Math.min(parsed.x,viewport.width-1), y=Math.min(parsed.y,viewport.height-1);
                await prepareRemoteSelect(page,x,y);
                await page.mouse.click(x,y);
            }
            else if (parsed.type === 'text') await page.keyboard.type(parsed.text);
            else if (parsed.type === 'key') await page.keyboard.press(parsed.key);
            else if(parsed.type==='drag') {
                await page.mouse.move(Math.min(parsed.x,viewport.width-1),Math.min(parsed.y,viewport.height-1));
                await page.mouse.down();
                try { await page.mouse.move(Math.min(parsed.toX,viewport.width-1),Math.min(parsed.toY,viewport.height-1),{steps:12}); }
                finally { await page.mouse.up(); }
            } else {
                if(parsed.x!==undefined&&parsed.y!==undefined)await page.mouse.move(Math.min(parsed.x,viewport.width-1),Math.min(parsed.y,viewport.height-1));
                await page.mouse.wheel(0, parsed.deltaY);
            }
        }
        // Lossless frames keep small text and form borders crisp. Photo-heavy pages
        // use high-quality JPEG to keep repeated screenshots reasonably small.
        let image = await page.screenshot({ type: 'png', fullPage: false, scale: 'css' });
        let mimeType = 'image/png';
        if (image.length > 1_000_000) {
            image = await page.screenshot({ type: 'jpeg', quality: 90, fullPage: false, scale: 'css' });
            mimeType = 'image/jpeg';
        }
        return { image: image.toString('base64'), mimeType, ...viewport, title: (await page.title()).slice(0,200), expiresAt: new Date(session.expiresAt).toISOString() };
    } finally { session.inputBusy = false; }
}

/** A person may keep a retained browser alive while using it, up to this long in total. */
export const HUMAN_SESSION_MAX_MS = 60 * 60_000;
const IDLE_MS = 15 * 60_000;
/** Push expiry to 15 minutes from now (capped at an hour since the handoff). Returns the new expiry, or null if the session is gone. */
export function touchHumanSession(id: string, revision: number): number | null {
    const session = sessions.get(id);
    if (!session?.human || revision !== session.revision || session.expiresAt <= Date.now()) return null;
    session.expiresAt = Math.max(session.expiresAt, Math.min(Date.now() + IDLE_MS, (session.firstHandoffAt ?? session.human.since) + HUMAN_SESSION_MAX_MS));
    return session.expiresAt;
}
/** The retained page for the live view, while that exact handoff is still waiting for a person. */
export function humanSessionPage(id: string, revision: number): FormPage | null {
    const session = sessions.get(id);
    return session?.human && revision === session.revision && session.expiresAt > Date.now() ? session.human.page : null;
}

/** Monitor one active submission. Input is accepted only by the separate, revision-bound handoff. */
export async function observeFormSession(id: string, requestControl: boolean) {
    const session = sessions.get(id);
    const page = session?.observedPage;
    if (!session || !page || session.cancelled || session.reply.state === 'finished' || session.expiresAt <= Date.now()) {
        return {ready: false};
    }
    if (requestControl) { session.takeover = true; return {requested: true}; }
    if (new URL(page.url()).origin !== session.origin) return {ready: false};
    const url = page.url();
    const frame = await page.screenshot({type:'jpeg', quality:75, fullPage:false, scale:'css'});
    if (url !== page.url() || session.human || session.cancelled) return {ready: false};
    return {ready:true, image:frame.toString('base64')};
}
