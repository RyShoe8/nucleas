'use client';
import { reviewerIds } from '@/lib/companies/reviewers';
import { useState } from 'react';
import { TEAM, TEAM_ROLES, type TeamRole } from '@/lib/companies/teamRoles';
export type Specialist = { id?: string; role: TeamRole; name: string; specialty?: string; remit: string; lessons?: string; active: boolean; reviewerEmployeeId?: string | null; reviewerEmployeeIds?: string[]; additional?: boolean; playbook?: { craft: string[]; bar: string[]; avoids: string[]; sources: string } };
export default function SpecialistEditor({ member, reviewers, save, cancel, readOnly = false }: { member?: Specialist; reviewers: { id: string; name: string }[]; save: (body: Record<string, unknown>) => Promise<boolean>; cancel: () => void; readOnly?: boolean }) {
    const [role, setRole] = useState<TeamRole>(member?.role ?? 'marketing'), [name, setName] = useState(member?.name ?? ''), [specialty, setSpecialty] = useState(member?.specialty ?? '');
    const [remit, setRemit] = useState(member?.remit ?? TEAM.marketing.remit), [lessons, setLessons] = useState(member?.lessons ?? ''), [selectedReviewers, setReviewers] = useState(() => reviewerIds(member)), [active, setActive] = useState(member?.active ?? true), [busy, setBusy] = useState(false);
    return <form className="space-y-4" onSubmit={async e => {
        e.preventDefault(); if (readOnly || busy) return;
        setBusy(true);
        try {
            if (await save({ action: member && !member.additional ? 'staff' : 'specialist', ...(member?.additional ? { memberId: member.id } : {}), role, displayName: name, specialty, remit, lessons, active, reviewerEmployeeIds: selectedReviewers })) cancel();
        } finally { setBusy(false); }
    }}>
        <h2 className="text-lg font-semibold">{member ? member.name : 'Add a specialist'}</h2>
        <fieldset disabled={readOnly || busy} className="space-y-4 min-w-0">
            <div className="grid gap-3 sm:grid-cols-2">
                <label className="text-sm">Name<input required maxLength={60} className="ui-control block w-full mt-1" value={name} onChange={e => setName(e.target.value)} /></label>
                <label className="text-sm">Field<select disabled={Boolean(member)} className="ui-control block w-full mt-1" value={role} onChange={e => { const next = e.target.value as TeamRole; setRole(next); if (remit === TEAM[role].remit) setRemit(TEAM[next].remit); }}>{TEAM_ROLES.filter(r => TEAM[r].active).map(r => <option key={r} value={r}>{TEAM[r].name}</option>)}</select></label>
                <label className="text-sm">Specialty<input maxLength={120} placeholder="Content editor, growth strategist…" className="ui-control block w-full mt-1" value={specialty} onChange={e => setSpecialty(e.target.value)} /></label>
                <fieldset className="text-sm"><legend className="font-medium">Human reviewers</legend><p className="text-xs text-text-secondary my-1">Everyone selected receives Needs You. With none selected, the organization owner reviews.</p><div className="max-h-40 overflow-y-auto space-y-2 rounded-lg border border-border p-2">{reviewers.map(r => <label key={r.id} className="flex items-center gap-2"><input type="checkbox" checked={selectedReviewers.includes(r.id)} onChange={e => setReviewers(ids => e.target.checked ? [...ids, r.id] : ids.filter(id => id !== r.id))} />{r.name}</label>)}</div></fieldset>
            </div>
            <label className="block text-sm">Responsibilities and standards<textarea required minLength={10} maxLength={2000} className="ui-control w-full min-h-24 mt-1" value={remit} onChange={e => setRemit(e.target.value)} /></label>
            <label className="block text-sm">Approved guidance<textarea maxLength={4000} className="ui-control w-full min-h-24 mt-1" placeholder="How this employee should approach their work…" value={lessons} onChange={e => setLessons(e.target.value)} /></label>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={active} onChange={e => setActive(e.target.checked)} />Assigned to this company</label>
        </fieldset>
        {member?.playbook && <details className="rounded-xl border border-border p-3 text-sm"><summary className="cursor-pointer">Methods & quality standards</summary><dl className="mt-3 space-y-3">{Object.entries(member.playbook).map(([key, value]) => <div key={key}><dt className="font-medium">{({ craft: 'Approach', bar: 'Quality bar', avoids: 'Avoid', sources: 'Trusted sources' } as Record<string, string>)[key]}</dt><dd className="text-text-secondary whitespace-pre-wrap">{Array.isArray(value) ? <ul className="list-disc pl-5 space-y-1">{value.map(line => <li key={line}>{line}</li>)}</ul> : value}</dd></div>)}</dl></details>}
        <div className="flex flex-wrap gap-2">{!readOnly && <button disabled={busy} className="ui-button-primary">{busy ? 'Saving…' : 'Save changes'}</button>}<button disabled={busy} type="button" className="ui-button" onClick={cancel}>{readOnly ? 'Back to team' : 'Cancel'}</button></div>
    </form>;
}
