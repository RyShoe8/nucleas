'use client';
import { useEffect, useState } from 'react';
import { TEAM } from '@/lib/companies/teamRoles';
import { MAX_MEETING_PARTICIPANTS } from '@/lib/companies/teamMeeting';
import AnswerPresentation from '../assistant/AnswerPresentation';
import { officeMeeting } from '../office/useOfficeVisit';
import MeetingRoom, { type MeetingOutcome, type MeetingSession } from './MeetingRoom';
import type { Specialist } from './SpecialistEditor';

type SavedPlan = { id: string; topic: string; plan: string; participants: string[]; createdAt: string };

export default function CompanyMeeting({ companyId, companyName, members, canManage, onBack, onPrepare }: { companyId: string; companyName: string; members: Specialist[]; canManage: boolean; onBack: () => void; onPrepare: (request: string) => void }) {
    const [participants, setParticipants] = useState<string[]>([]), [agenda, setAgenda] = useState('');
    const [session, setSession] = useState<MeetingSession | null>(null), [outcome, setOutcome] = useState<MeetingOutcome | null>(null);
    const [plans, setPlans] = useState<SavedPlan[]>([]), [revision, setRevision] = useState(0);
    const invited = participants.filter(id => members.some(m => m.id === id));

    useEffect(() => {
        const c = new AbortController();
        void fetch(`/api/os/companies/${companyId}/plans`, { signal: c.signal }).then(r => r.ok ? r.json() : { plans: [] }).then(b => { if (!c.signal.aborted) setPlans(b.plans ?? []); }).catch(() => {});
        return () => c.abort();
    }, [companyId, revision]);

    function start() {
        if (!invited.length || !agenda.trim()) return;
        const next = { id: crypto.randomUUID(), topic: agenda.trim(), participants: members.filter(m => m.id && invited.includes(m.id)) };
        setOutcome(null); setSession(next); setAgenda('');
    }
    function end(result: MeetingOutcome) {
        setSession(null); setOutcome(result);
        if (result.finalized) setRevision(n => n + 1);
    }
    // Everyone invited (and you) sit in the conference room from Start until Finalize/Reject, or until you leave this screen.
    useEffect(() => {
        if (!session) return;
        const seats = { id: session.id, companyId, title: session.topic, participants: session.participants.map(p => ({ id: p.id!, role: p.role })) };
        void officeMeeting('start', seats);
        return () => { void officeMeeting('end', seats); };
    }, [session, companyId]);

    if (session) return <MeetingRoom key={session.id} companyId={companyId} companyName={companyName} session={session} onEnd={end} />;

    return <div className="meeting-setup space-y-5 min-w-0">
        <button className="ui-button" onClick={onBack}>← Team</button>
        {outcome && <div role="status" className={`rounded-2xl border p-4 space-y-3 ${outcome.finalized ? 'border-emerald-500/40' : 'border-border'}`}>
            {outcome.finalized ? <>
                <p className="font-medium">Plan finalized and saved. The meeting has ended.</p>
                <div className="flex flex-wrap gap-2">{canManage && <button className="ui-button-primary" onClick={() => onPrepare(`${outcome.topic}\n\nCarry out this agreed plan:\n${outcome.plan}`.slice(0, 6000))}>Prepare work from this plan</button>}<button className="ui-button" onClick={() => setOutcome(null)}>Close</button></div>
            </> : <div className="flex flex-wrap items-center justify-between gap-2"><p className="font-medium">Plan rejected. The meeting has ended and nothing was saved.</p><button className="ui-button" onClick={() => setOutcome(null)}>Close</button></div>}
        </div>}
        <header><h2 className="text-lg font-semibold">Plan with {companyName}’s team</h2><p className="mt-1 text-sm text-text-secondary">Invite employees and set the agenda. The team drafts a plan, you discuss and edit it together, then finalize or reject it.</p></header>
        <form className="meeting-brief space-y-5" onSubmit={e => { e.preventDefault(); start(); }}>
            <label className="block text-sm font-medium">What should we plan?<textarea className="ui-control block w-full mt-2 min-h-24" required maxLength={2000} value={agenda} onChange={e => setAgenda(e.target.value)} placeholder="A plan to grow our audience over the next quarter while keeping costs reasonable" /></label>
            <fieldset className="meeting-participants min-w-0"><legend className="mb-2 text-sm font-medium">Participants · {invited.length}/{MAX_MEETING_PARTICIPANTS}</legend><div className="grid gap-2 sm:grid-cols-2">{members.filter(m => m.id).map(m => <label key={m.id} data-selected={invited.includes(m.id!)} className="meeting-invite flex items-center gap-3 rounded-xl border border-border p-3 text-sm cursor-pointer"><input type="checkbox" checked={invited.includes(m.id!)} disabled={!invited.includes(m.id!) && invited.length >= MAX_MEETING_PARTICIPANTS} onChange={e => setParticipants(e.target.checked ? [...invited, m.id!] : invited.filter(id => id !== m.id))} /><span className="min-w-0"><strong className="block break-words">{m.name}</strong><span className="text-xs text-text-secondary">{m.specialty || TEAM[m.role].name}</span></span></label>)}</div></fieldset>

            <button className="ui-button-primary" disabled={!invited.length || !agenda.trim()}>Start meeting</button>
            <p className="text-xs text-text-secondary">Private to you. Work starts only after you finalize a plan and confirm the work.</p>
        </form>
        {plans.length > 0 && <section className="space-y-2"><h3 className="text-sm font-semibold">Finalized plans</h3>{plans.map(p => <details key={p.id} className="rounded-xl border border-border"><summary className="cursor-pointer px-4 py-3 text-sm"><span className="font-medium">{p.topic}</span><span className="ml-2 text-xs text-text-secondary">{new Date(p.createdAt).toLocaleDateString()}{p.participants.length ? ` · ${p.participants.join(', ')}` : ''}</span></summary><div className="border-t border-border px-4 py-3"><AnswerPresentation text={p.plan} />{canManage && <button className="ui-button mt-2" onClick={() => onPrepare(`${p.topic}\n\nCarry out this agreed plan:\n${p.plan}`.slice(0, 6000))}>Prepare work from this plan</button>}</div></details>)}</section>}
    </div>;
}
