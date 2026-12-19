'use client';
import ErrorMessage from '@/components/os/errors/ErrorMessage';
import { useEffect, useRef, useState } from 'react';
import { TEAM } from '@/lib/companies/teamRoles';
import { discussRequest, draftRequest, extractPlan, freshEyesRequest } from '@/lib/companies/meetingPlan';
import AnswerPresentation from '../assistant/AnswerPresentation';
import AnswerDetails from '../assistant/AnswerDetails';
import { askTeam, type TeamQuestion } from '../TeamAnswer';
import type { Specialist } from './SpecialistEditor';

export interface MeetingSession { id: string; topic: string; participants: Specialist[] }
type Turn = TeamQuestion & { plan?: string | null };
export type MeetingOutcome = { finalized: true; plan: string; topic: string } | { finalized: false };

function Working({ turn }: { turn: Turn }) {
    const [now, setNow] = useState(() => Date.now());
    useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
    const s = Math.max(0, Math.round((now - turn.startedAt) / 1000));
    return <p className="flex items-center gap-2 text-sm" aria-live="polite"><span className="h-2 w-2 shrink-0 rounded-full bg-primary animate-pulse" aria-hidden /><span className="min-w-0">{turn.progress.at(-1) ?? 'The team is reading the agenda'}</span><span className="ml-auto shrink-0 text-[10px] tabular-nums text-text-secondary">{s >= 60 ? `${Math.floor(s / 60)}m ${s % 60}s` : `${s}s`}</span></p>;
}

/**
 * The meeting itself: the team drafts a plan, you discuss it with them and edit it,
 * then Finalize (save it) or Reject (discard it). Either ends the meeting.
 */
export default function MeetingRoom({ companyId, companyName, session, onEnd }: { companyId: string; companyName: string; session: MeetingSession; onEnd: (outcome: MeetingOutcome) => void }) {
    const [turns, setTurns] = useState<Turn[]>([]), [plan, setPlan] = useState(''), [edited, setEdited] = useState(false), [editing, setEditing] = useState(false);
    const [note, setNote] = useState(''), [confirmReject, setConfirmReject] = useState(false), [saving, setSaving] = useState(false), [error, setError] = useState('');
    const [review, setReview] = useState<{ plan: string; issues: { problem: string; fix: string }[] } | null>(null), [reviewing, setReviewing] = useState(false);
    const pending = useRef(false), started = useRef(false), endRef = useRef<HTMLDivElement>(null);
    const editedRef = useRef(edited);
    useEffect(() => { editedRef.current = edited; }, [edited]);
    const busy = turns.some(t => t.status === 'working');
    const participantIds = session.participants.map(p => p.id!);

    useEffect(() => { endRef.current?.scrollIntoView({ block: 'end', behavior: 'smooth' }); }, [turns.length]);

    async function send(display: string, request: string) {
        if (pending.current) return;
        pending.current = true; setError('');
        const id = crypto.randomUUID();
        setTurns(old => [...old, { id, question: display, startedAt: Date.now(), status: 'working', progress: [] }]);
        const update = (patch: Partial<Turn>) => setTurns(old => old.map(t => t.id === id ? { ...t, ...patch } : t));
        try {
            const result = await askTeam(companyId, request, text => setTurns(old => old.map(t => t.id === id ? { ...t, progress: [...t.progress.filter(p => p !== text), text].slice(-30) } : t)), { participants: participantIds, sessionId: session.id });
            if (result.error || !result.reply?.text || result.reply.role === 'status') update({ ...result.reply, status: 'failed', error: result.error || result.reply?.text || 'The team did not answer.' });
            else {
                const revised = extractPlan(result.reply.text);
                update({ ...result.reply, status: 'done', plan: revised });
                // A revision replaces the plan unless you have edited it since; then you choose.
                if (revised && !editedRef.current) setPlan(revised);
            }
        } catch { update({ status: 'failed', error: 'The connection was interrupted. Try again.' }); }
        finally { pending.current = false; }
    }

    useEffect(() => {
        if (started.current) return;
        started.current = true;
        void send(session.topic, draftRequest(session.topic));
        // Runs once when the meeting opens.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    function discuss() {
        const text = note.trim();
        if (!text || busy) return;
        setNote('');
        void send(text, plan.trim() ? discussRequest(plan, text) : `${text}\n\nWrite the complete plan under a "## Plan" heading.`);
        setEdited(false);
    }

    /** Finalize first asks a fresh-eyes reviewer, who sees only the plan, what is missing. You decide what to do with it. */
    async function finalize() {
        const text = plan.trim();
        if (!text || saving || reviewing) return;
        if (review?.plan === text) return save();
        setReviewing(true); setError('');
        try {
            const res = await fetch(`/api/os/companies/${companyId}/plans/review`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ topic: session.topic, plan: text }) });
            const body = await res.json().catch(() => ({}));
            if (res.ok && Array.isArray(body.issues) && body.issues.length) { setReview({ plan: text, issues: body.issues }); return; }
        } catch { /* The review is an extra check; without it the plan saves as before. */ }
        finally { setReviewing(false); }
        await save();
    }

    function fixGaps() {
        if (!review || busy) return;
        void send('Fix the gaps the fresh-eyes review found', freshEyesRequest(plan, review.issues));
        setReview(null); setEdited(false);
    }

    async function save() {
        if (!plan.trim() || saving) return;
        setSaving(true); setError('');
        try {
            const res = await fetch(`/api/os/companies/${companyId}/plans`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ topic: session.topic, plan: plan.trim(), participants: session.participants.map(p => p.name), sessionId: session.id }) });
            const body = await res.json().catch(() => ({}));
            if (!res.ok) throw Error(body.error ?? 'Could not save the plan.');
            onEnd({ finalized: true, plan: plan.trim(), topic: session.topic });
        } catch (e) { setError((e as Error).message || 'Could not save the plan.'); }
        finally { setSaving(false); }
    }

    const stage = !plan.trim() ? 0 : 1;
    return <div className="meeting-room-host min-w-0 space-y-4">
        <header className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0"><p className="text-[11px] uppercase tracking-wider text-text-secondary">Meeting · {companyName}</p><h2 className="text-lg font-semibold break-words">{session.topic}</h2></div>
                <ol className="flex items-center gap-1 text-xs" aria-label="Meeting stage">{['Draft', 'Discuss & edit', 'Finalize'].map((label, i) => <li key={label} className={`rounded-full border px-2 py-0.5 ${i === stage ? 'border-primary bg-primary/15 text-text-primary' : i < stage ? 'border-border text-text-secondary' : 'border-border text-text-secondary/60'}`}>{i < stage ? '✓ ' : ''}{label}</li>)}</ol>
            </div>
            <ul className="flex flex-wrap gap-1.5">{session.participants.map(p => <li key={p.id} className="inline-flex items-center gap-1.5 rounded-full border border-border px-2 py-0.5 text-xs"><span className="grid h-4 w-4 place-items-center rounded-full bg-background-card text-[10px] font-semibold text-primary">{p.name.slice(0, 1)}</span>{p.name}<span className="text-text-secondary">· {p.specialty || TEAM[p.role].name}</span></li>)}</ul>
        </header>

        <div className="meeting-room-columns grid gap-4 lg:grid-cols-2">
            <section className="meeting-plan min-w-0 rounded-2xl border border-border flex flex-col" aria-label="Plan">
                <div className="flex items-center justify-between gap-2 border-b border-border px-4 py-2">
                    <h3 className="text-sm font-semibold">Plan{edited ? <span className="ml-2 text-xs font-normal text-text-secondary">· edited by you</span> : null}</h3>
                    {plan.trim() || editing ? <button type="button" className="text-xs text-primary hover:underline" onClick={() => setEditing(e => !e)}>{editing ? 'Done editing' : 'Edit plan'}</button> : null}
                </div>
                <div className="flex-1 px-4 py-3 min-h-48">
                    {editing ? <textarea data-voice-draft={companyId} className="ui-control block h-full min-h-72 w-full font-mono text-xs" value={plan} maxLength={40_000} onChange={e => { setPlan(e.target.value); setEdited(true); }} aria-label="Edit the plan" />
                        : plan.trim() ? <AnswerPresentation text={plan} />
                        : <p className="text-sm text-text-secondary">{busy ? 'The team is drafting a plan…' : <>No plan yet. Ask the team for one below, or <button type="button" className="text-primary underline" onClick={() => setEditing(true)}>write it yourself</button>.</>}</p>}
                </div>
                <div className="flex flex-wrap items-center gap-2 border-t border-border px-4 py-3">
                    {plan.trim() ? <button type="button" className="ui-button-primary" disabled={busy || saving || reviewing} onClick={() => void finalize()}>{saving ? 'Saving…' : reviewing ? 'Checking with fresh eyes…' : review?.plan === plan.trim() ? 'Finalize anyway' : 'Finalize plan'}</button> : !busy && <button type="button" className="ui-button-primary" onClick={() => void send(session.topic, draftRequest(session.topic))}>{turns.some(t => t.status === 'failed') ? 'Retry draft' : 'Draft plan'}</button>}
                    {confirmReject
                        ? <><span className="text-xs text-text-secondary">Discard this plan and end the meeting?</span><button type="button" className="ui-button text-red-400" onClick={() => onEnd({ finalized: false })}>Yes, reject</button><button type="button" className="ui-button" onClick={() => setConfirmReject(false)}>Keep going</button></>
                        : <button type="button" className="ui-button" disabled={saving} onClick={() => setConfirmReject(true)}>{plan.trim() ? 'Reject plan' : 'End meeting'}</button>}
                    {plan.trim() && <span className="text-[11px] text-text-secondary">Finalize checks the plan with fresh eyes, then saves it; it does not assign work.</span>}
                </div>
                {review && review.plan === plan.trim() && <div role="status" className="space-y-2 border-t border-amber-500/40 px-4 py-3 text-sm">
                    <p className="font-medium">Fresh-eyes review: {review.issues.length} possible gap{review.issues.length === 1 ? '' : 's'}</p>
                    <p className="text-xs text-text-secondary">A reviewer who saw only the plan, not this meeting, says the people carrying it out would have to guess here.</p>
                    <ol className="list-decimal space-y-1 pl-5">{review.issues.map((i, n) => <li key={n}>{i.problem}{i.fix ? <span className="block text-xs text-text-secondary">Suggested fix: {i.fix}</span> : null}</li>)}</ol>
                    <div className="flex flex-wrap gap-2"><button type="button" className="ui-button-primary" disabled={busy} onClick={fixGaps}>Ask the team to fix these</button><button type="button" className="ui-button" disabled={saving} onClick={() => void save()}>Finalize anyway</button></div>
                </div>}
            </section>

            <section className="meeting-discussion min-w-0 rounded-2xl border border-border flex flex-col max-h-[70vh]" aria-label="Discussion">
                <h3 className="border-b border-border px-4 py-2 text-sm font-semibold">Discussion</h3>
                <div className="flex-1 overflow-y-auto px-3 py-3 space-y-3" style={{ overflowAnchor: 'none' }}>
                    {turns.map(t => <div key={t.id} className="space-y-2">
                        <div className="flex justify-end"><p className="max-w-[92%] whitespace-pre-wrap rounded-xl border border-primary/35 bg-primary/15 px-3 py-2 text-sm">{t.question}</p></div>
                        <div className="ui-card rounded-xl px-3 py-2 text-sm">
                            {t.status === 'working' && <Working turn={t} />}
                            {t.status === 'failed' && <><ErrorMessage className="text-amber-300">{t.error}</ErrorMessage>{plan.trim() && <button type="button" className="ui-button" disabled={busy} onClick={() => void send(t.question, discussRequest(plan, t.question))}>Retry discussion</button>}<AnswerDetails stages={t.stages} evidence={t.evidence} contextSources={t.contextSources} costMicros={t.costMicros} /></>}
                            {t.status === 'done' && t.text && <>
                                <AnswerPresentation text={t.text} />
                                {t.plan && t.plan !== plan && <button type="button" className="ui-button mt-2" onClick={() => { setPlan(t.plan!); setEdited(false); }}>{edited ? 'Replace my edits with this plan' : 'Use this version of the plan'}</button>}
                                <AnswerDetails stages={t.stages} evidence={t.evidence} contextSources={t.contextSources} costMicros={t.costMicros} />
                            </>}
                        </div>
                    </div>)}
                    <div ref={endRef} />
                </div>
                <form className="border-t border-border p-3 space-y-2" onSubmit={e => { e.preventDefault(); discuss(); }}>
                    <textarea className="ui-control block w-full min-h-20 text-sm" maxLength={6000} value={note} disabled={busy} onChange={e => setNote(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); discuss(); } }} placeholder={plan.trim() ? 'Push back, ask a question or suggest a change… the team revises the plan.' : 'Tell the team what the plan should cover…'} aria-label="Message the team" />
                    <div className="flex items-center justify-between gap-2"><span className="text-[11px] text-text-secondary">{edited ? 'Your edits to the plan are shared with the team.' : 'Private to you. Nothing is assigned until you act on the plan.'}</span><button className="ui-button-primary" disabled={busy || !note.trim()}>{busy ? 'Team is talking…' : 'Send'}</button></div>
                </form>
            </section>
        </div>
        {error && <ErrorMessage className="text-sm text-red-400">{error}</ErrorMessage>}
    </div>;
}
