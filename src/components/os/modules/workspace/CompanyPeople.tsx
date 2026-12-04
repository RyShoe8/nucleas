'use client';
import { reviewerIds } from '@/lib/companies/reviewers';
import ErrorMessage from '@/components/os/errors/ErrorMessage';
import { useEffect, useState } from 'react';
import dynamic from 'next/dynamic';
import { TEAM, type TeamRole } from '@/lib/companies/teamRoles';
import { useWindowManager } from '@/hooks/os/useWindowManager';
import SpecialistEditor, { type Specialist } from './SpecialistEditor';
import CompanyMeeting from './CompanyMeeting';
import RetainedSection from './RetainedSection';
import { SharedBoard } from '../TeamEvidence';
const GiveWork = dynamic(() => import('./GiveWork'));

type Assignment = { id: string; teamRole?: TeamRole; assignedMemberId?: string; responsibilityId?: string; status: string };
type PeopleData = { board?: import('@/lib/companies/teamBoard').TeamBoardView; members: Specialist[]; specialists?: Specialist[]; reviewers: { id: string; name: string }[]; canManage: boolean; jobs: Assignment[]; builds?: Assignment[]; responsibilities?: Assignment[] };
type View = 'team' | 'manage' | 'profile' | 'meeting' | 'prepare';
export default function CompanyPeople({ companyId, companyName }: { companyId: string; companyName: string }) {
    const wm = useWindowManager();
    const [data, setData] = useState<PeopleData | null>(null), [error, setError] = useState(''), [revision, setRevision] = useState(0);
    const [view, setView] = useState<View>('team'), [editing, setEditing] = useState<Specialist>(), [returnTo, setReturnTo] = useState<View>('team');
    const [proposal, setProposal] = useState('');
    useEffect(() => {
        const c = new AbortController();
        void fetch(`/api/os/companies/${companyId}/team`, { signal: c.signal }).then(async r => { if (!r.ok) throw Error('Could not load this team.'); return r.json(); })
            .then(body => { if (!c.signal.aborted) { setData(body); setError(''); } }).catch(e => { if (!c.signal.aborted) setError(e.message); });
        return () => c.abort();
    }, [companyId, revision]);
    async function save(body: Record<string, unknown>) {
        try {
            const response = await fetch(`/api/os/companies/${companyId}/team`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
            const result = await response.json();
            if (!response.ok) throw Error(result.error ?? 'Could not save this employee.');
            setError(''); setRevision(n => n + 1); window.dispatchEvent(new Event('nucleas:companies-changed')); return true;
        } catch (e) { setError((e as Error).message || 'Could not save this employee.'); return false; }
    }
    const members = [...(data?.members ?? []), ...(data?.specialists ?? [])].filter(m => TEAM[m.role].active);
    const active = members.filter(m => m.active);
    const edit = (member?: Specialist) => { setError(''); setEditing(member); setReturnTo(view); setView('profile'); };
    const work = (m: Specialist) => wm.open('work', { payload: { companyId, companyName, role: m.role, ...(m.id ? { assignedMemberId: m.id, ownerKind: m.additional ? 'additional' : 'primary' } : {}) } });
    const count = (m: Specialist) => [...(data?.jobs ?? []).filter(j => !j.responsibilityId), ...(data?.responsibilities ?? []), ...(data?.builds ?? []).filter(b => ['planning', 'proposed', 'queued', 'building', 'ready', 'failed'].includes(b.status)).map(b => ({ ...b, teamRole: b.teamRole ?? 'engineering' }))].filter(j => (m.additional ? j.assignedMemberId === m.id : (!j.assignedMemberId || j.assignedMemberId === m.id) && j.teamRole === m.role) && !['archived', 'rejected', 'done'].includes(j.status)).length;
    return <section className="min-w-0 space-y-4">
        {error && <ErrorMessage className="text-red-400">{error}</ErrorMessage>}
        {!data && !error && <p>Loading team…</p>}
        <RetainedSection active={view === 'team'}>
            <header className="mb-4 flex flex-wrap items-center justify-between gap-3"><h2 className="text-lg font-semibold">Team <span className="text-sm font-normal text-text-secondary">· {active.length}</span></h2><div className="flex flex-wrap gap-2"><button className="ui-button-primary" disabled={!active.some(m => m.id)} onClick={() => setView('meeting')}>Start meeting</button>{data?.canManage && <button className="ui-button" onClick={() => setView('manage')}>Manage team</button>}</div></header>
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{active.map(m => <article key={m.id ?? m.role} className="rounded-2xl border border-border p-4 space-y-3">
                <button className="group flex w-full items-center gap-3 text-left rounded-lg focus-visible:outline focus-visible:outline-primary" onClick={() => edit(m)} aria-label={`${m.name}, profile and guidance`}><span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-background-card text-primary font-semibold">{m.name.slice(0, 1)}</span><span className="min-w-0"><strong className="block break-words group-hover:underline">{m.name}</strong><span className="text-xs text-text-secondary">{m.specialty || TEAM[m.role].name}</span></span><span className="ml-auto text-text-secondary" aria-hidden>›</span></button>
                <p className="text-sm text-text-secondary line-clamp-2">{m.remit}</p>
                <div className="border-t border-border pt-3 flex flex-wrap items-center justify-between gap-2"><button className="text-sm font-medium text-primary min-h-10 hover:underline" onClick={() => work(m)}>{count(m)} active assignments →</button><span className="text-xs text-text-secondary">Review: {reviewerIds(m).map(id => data?.reviewers.find(p => p.id === id)?.name).filter(Boolean).join(', ') || 'Organization owner'}</span></div>
            </article>)}</div>
            {data && !active.length && <p className="text-sm text-text-secondary">No employees assigned yet.{data.canManage ? ' Open Manage team to choose who works here.' : ''}</p>}
            {data?.board && <div className="mt-4"><SharedBoard board={data.board} /></div>}
        </RetainedSection>
        {view === 'manage' && data?.canManage && <div className="space-y-4"><button className="ui-button" onClick={() => setView('team')}>← Team</button><header className="flex flex-wrap items-center justify-between gap-3"><h2 className="text-lg font-semibold">Manage team</h2><button className="ui-button-primary" onClick={() => edit()}>Add specialist</button></header><p className="text-sm text-text-secondary">Assign an available employee, or add another specialist in the same field. Edit their profile to rename them, set guidance or remove their assignment.</p><ul className="divide-y divide-border rounded-xl border border-border">{members.map(m => <li key={m.id ?? m.role}><button className="w-full flex items-center justify-between gap-3 p-4 text-left hover:bg-background-card" onClick={() => edit(m)}><span className="min-w-0"><strong className="block break-words">{m.name}</strong><span className="text-xs text-text-secondary">{m.specialty || TEAM[m.role].name}{m.active ? ' · Assigned' : ' · Not assigned'}</span></span><span className="text-sm text-primary">{m.active ? 'Edit' : 'Assign'} →</span></button></li>)}</ul><p className="text-xs text-text-secondary">Tester is reserved and inactive.</p></div>}
        {view === 'profile' && data && <SpecialistEditor key={editing?.id ?? editing?.role ?? 'new'} member={editing} reviewers={data.reviewers} save={save} cancel={() => setView(returnTo)} readOnly={!data.canManage} />}
        {data && <RetainedSection active={view === 'meeting'}><CompanyMeeting companyId={companyId} companyName={companyName} members={active} canManage={data.canManage} onBack={() => setView('team')} onPrepare={request => { setProposal(request); setView('prepare'); }} /></RetainedSection>}
        {view === 'prepare' && data?.canManage && <GiveWork companyId={companyId} initialRequest={proposal} onCancel={() => setView('meeting')} onCreated={jobId => { setView('meeting'); wm.open('work', { payload: { companyId, companyName, jobId } }); }} onResponsibility={responsibilityId => { setView('meeting'); wm.open('work', { payload: { companyId, companyName, responsibilityId } }); }} />}
    </section>;
}
