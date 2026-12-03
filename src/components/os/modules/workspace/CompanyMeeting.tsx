'use client';
import { useEffect, useRef, useState } from 'react';
import { TEAM } from '@/lib/companies/teamRoles';
import { MAX_MEETING_PARTICIPANTS } from '@/lib/companies/teamMeeting';
import TeamAnswer, { askTeam, type TeamQuestion } from '../TeamAnswer';
import type { Specialist } from './SpecialistEditor';
import { officeMeeting } from '../office/useOfficeVisit';

export default function CompanyMeeting({ companyId, companyName, members, canManage, onBack, onPrepare }: { companyId: string; companyName: string; members: Specialist[]; canManage: boolean; onBack: () => void; onPrepare: (request: string) => void }) {
    const [participants, setParticipants] = useState<string[]>([]), [agenda, setAgenda] = useState(''), [questions, setQuestions] = useState<TeamQuestion[]>([]);
    const textarea = useRef<HTMLTextAreaElement>(null);
    const pending = useRef(false);
    const seats = useRef<Parameters<typeof officeMeeting>[1] | null>(null);
    useEffect(() => () => { if (seats.current) void officeMeeting('end', seats.current); }, []);
    const busy = questions.some(q => q.status === 'working');
    const invited = participants.filter(id => members.some(m => m.id === id));
    const update = (id: string, patch: Partial<TeamQuestion>) => setQuestions(old => old.map(q => q.id === id ? { ...q, ...patch } : q));
    async function discuss() {
        if (pending.current || !invited.length || !agenda.trim()) return;
        pending.current = true;
        const id = crypto.randomUUID(), question = agenda.trim();
        setQuestions(old => [...old, { id, question, startedAt: Date.now(), status: 'working', progress: [] }]); setAgenda('');
        // One office meeting for this screen: everyone stays in the conference room until you leave it.
        seats.current = { id: seats.current?.id ?? id, companyId, title: question, participants: members.filter(m => m.id && invited.includes(m.id)).map(m => ({ id: m.id!, role: m.role })) };
        void officeMeeting('start', seats.current);
        try {
            const result = await askTeam(companyId, question, text => setQuestions(old => old.map(q => q.id === id ? { ...q, progress: [...q.progress.filter(p => p !== text), text].slice(-30) } : q)), { participants: invited });
            if (result.error || !result.reply?.text || result.reply.role === 'status') update(id, { status: 'failed', error: result.error || result.reply?.text || 'The meeting did not return an answer.' });
            else update(id, { ...result.reply, status: 'done' });
        } catch { update(id, { status: 'failed', error: 'The connection was interrupted. Check your private Ask history before retrying.' }); }
        finally { pending.current = false; }
    }
    return <div className="space-y-4 min-w-0">
        <button className="ui-button" onClick={onBack}>← Team</button>
        <header><h2 className="text-lg font-semibold">Plan with {companyName}’s team</h2><p className="mt-1 text-sm text-text-secondary">Choose up to three employees, discuss a decision, then prepare work from the recommendation.</p></header>
        <form className="space-y-4" onSubmit={e => { e.preventDefault(); void discuss(); }}>
            <fieldset disabled={busy} className="min-w-0"><legend className="mb-2 text-sm font-medium">Participants · {invited.length}/{MAX_MEETING_PARTICIPANTS}</legend><div className="grid gap-2 sm:grid-cols-2">{members.filter(m => m.id).map(m => <label key={m.id} className="flex items-center gap-3 rounded-xl border border-border p-3 text-sm cursor-pointer"><input type="checkbox" checked={invited.includes(m.id!)} disabled={!invited.includes(m.id!) && invited.length >= MAX_MEETING_PARTICIPANTS} onChange={e => setParticipants(e.target.checked ? [...invited, m.id!] : invited.filter(id => id !== m.id))} /><span className="min-w-0"><strong className="block break-words">{m.name}</strong><span className="text-xs text-text-secondary">{m.specialty || TEAM[m.role].name}</span></span></label>)}</div></fieldset>
            <label className="block text-sm font-medium">What should we decide?<textarea ref={textarea} className="ui-control block w-full mt-2 min-h-24" required maxLength={6000} disabled={busy} value={agenda} onChange={e => setAgenda(e.target.value)} placeholder="How should we grow our audience while keeping costs reasonable?" /></label>
            <button className="ui-button-primary" disabled={busy || !invited.length || !agenda.trim()}>{busy ? 'Meeting in progress…' : questions.length ? 'Continue discussion' : 'Start discussion'}</button>
            <p className="text-xs text-text-secondary">Private to you; saved in your Ask history. Work starts only after you review and confirm it.</p>
        </form>
        {questions.map(item => <TeamAnswer key={item.id} item={item} companyName={companyName} canManage={canManage} onDismiss={() => setQuestions(old => old.filter(q => q.id !== item.id))} onFollowUp={() => { textarea.current?.focus(); textarea.current?.scrollIntoView({ block: 'center', behavior: 'smooth' }); }} onHandOff={onPrepare} />)}
    </div>;
}
