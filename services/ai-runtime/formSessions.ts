import { randomUUID } from 'node:crypto';
import { formDecisionSchema, type FormDecision, type FormObservation, type GuidedSubmissionReply } from '../../src/lib/submissions/formAgent';
import { publicSubmissionSchema } from '../../src/lib/submissions/publicForm';
import { submitPublicListing } from './publicSubmission';
import { FORM_TIMING } from '../../src/lib/submissions/timing';
import { accountSecretSchema, type AccountSecret } from '../../src/lib/submissions/accountFlow';

type Session = { id: string; revision: number; expiresAt: number; reply: GuidedSubmissionReply; pending?: (decision: FormDecision) => void; accountSecret?: AccountSecret; cancelled?: boolean; wake: Set<() => void>; timer?: ReturnType<typeof setTimeout> };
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
    if ([...sessions.values()].filter(s => s.reply.state !== 'finished').length >= 3) throw Error('All form browsers are busy. Try again shortly.');
    const id = randomUUID();
    const session: Session = { id, revision: 0, expiresAt: Date.now() + FORM_TIMING.sessionMs, reply: { state: 'running', sessionId: id, revision: 0 }, wake: new Set() };
    sessions.set(id, session);
    void submitPublicListing(input, { ...options, decide: observation => pause(session, observation), takeAccountSecret: () => { const secret = session.accountSecret; session.accountSecret = undefined; return secret; } })
        .catch(() => ({ status: 'uncertain' as const, url: input.url, message: 'The browser session ended unexpectedly. Check the destination before retrying.' }))
        .then(result => {
            session.accountSecret = undefined;
            session.reply = { state: 'finished', result }; notify(session);
            session.timer = setTimeout(() => sessions.delete(id), 60_000); session.timer.unref();
        });
    return snapshot(session);
}
export async function advanceFormSession(input: { sessionId: string; revision?: number; decision?: unknown; accountSecret?: unknown; cancel?: boolean }): Promise<GuidedSubmissionReply> {
    const session = sessions.get(input.sessionId);
    if (!session) throw Error('The form browser expired. Check the destination before retrying.');
    if (input.cancel) {
        session.accountSecret = undefined;
        session.cancelled = true;
        if (session.reply.state === 'waiting') session.reply = { state: 'running', sessionId: session.id, revision: session.revision };
        session.pending?.({ action: 'handoff', reason: 'Nucleas stopped this browser session before another action.' });
        return snapshot(session);
    }
    if (input.decision !== undefined) {
        const decision = formDecisionSchema.parse(input.decision);
        // A retried response cannot repeat a write. Return the latest snapshot instead.
        if (session.reply.state === 'waiting' && input.revision === session.revision && session.pending) {
            if (input.accountSecret !== undefined && ['account', 'verify_account'].includes(decision.action)) session.accountSecret = accountSecretSchema.parse(input.accountSecret);
            session.reply = { state: 'running', sessionId: session.id, revision: session.revision };
            session.pending(decision);
        }
    }
    return snapshot(session);
}
