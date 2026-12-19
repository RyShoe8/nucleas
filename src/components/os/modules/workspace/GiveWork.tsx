'use client';
import {enabled} from '@/lib/voice/desktopActions';
import TeamPlan from './TeamPlan';
import ErrorMessage from '@/components/os/errors/ErrorMessage';
import { useEffect, useRef, useState } from 'react';
import { useWindowManager } from '@/hooks/os/useWindowManager';
import { useOsCompanies } from '../CompaniesModule';
import { TEAM, TEAM_ROLES, type TeamRole } from '@/lib/companies/teamRoles';
import WorkResources from './WorkResources';
import ScheduleEditor from './ScheduleEditor';
import type { WorkDraft } from '@/lib/work/drafts';
import { workAgreementSchema, type WorkAgreement } from '@/lib/work/agreements';
import { defaultWorkProposal, type WorkProposal } from '@/lib/work/proposal';
import { useVoiceWorkspace } from '../../voice/VoiceWorkspace';
import { scheduleLabel } from '../jobs/JobPrimitives';

export default function GiveWork({ companyId: initial, initialRole, initialAssignedMemberId, initialRequest, onCancel, onCreated, onResponsibility, draft, draftTurnId }: { draftTurnId?: string; draft?: WorkDraft; companyId?: string; initialRole?: TeamRole; initialAssignedMemberId?: string; initialRequest?: string; onCancel: () => void; onCreated: (id: string) => void; onResponsibility?: (id: string) => void }) {
    const { companies } = useOsCompanies();
    const wm = useWindowManager();
    const [companyId, setCompanyId] = useState(initial ?? draft?.companyId ?? '');
    const [step, setStep] = useState(0), [outcome, setOutcome] = useState(draft?.outcome ?? initialRequest ?? '');
    const [mode, setMode] = useState<WorkAgreement['mode']>(draft?.mode ?? 'once');
    const [role, setRole] = useState<TeamRole>(initialRole ?? draft?.role ?? 'marketing');
    const [owner, setOwner] = useState(initialAssignedMemberId ?? '');
    const [standard, setStandard] = useState(draft?.standard ?? ''), [gates, setGates] = useState('');
    const [targets, setTargets] = useState(''), [sources, setSources] = useState('');
    const [schedule, setSchedule] = useState<NonNullable<WorkAgreement['schedule']>>(draft?.schedule ?? { kind: 'weekly', weekdays: [1], time: '09:00', timezone: Intl.DateTimeFormat().resolvedOptions().timeZone });
    const [threshold, setThreshold] = useState(85), [maxPending, setMaxPending] = useState(3);
    const [level, setLevel] = useState<WorkAgreement['level']>(draft?.level);
    const [assetIds, setAssetIds] = useState<string[]>(draft?.assetIds ?? []), [uploading, setUploading] = useState(false);
    const [proposal, setProposal] = useState<WorkProposal | null>(null), [error, setError] = useState(''), [busy, setBusy] = useState(false);
    const [teamReview,setTeamReview]=useState(false);
    const [people, setPeople] = useState<{ id: string; role: TeamRole; active: boolean; name: string; specialty?: string }[]>([]);
    const [inventory, setInventory] = useState<{ source: string; targets: { key: string; name: string; url: string; status: string }[] } | null>(null);
    const pending = useRef<AbortController | null>(null);
    const name = companies?.find(c => c.id === companyId)?.name ?? draft?.companyName ?? 'Company';
    useVoiceWorkspace({ moduleId: 'work', companyId, companyName: name, section: ['outcome', 'approach', 'confirm'][step] }, 30);
    useEffect(() => () => pending.current?.abort(), []);
    useEffect(() => {
        if (!companyId) return;
        const c = new AbortController();
        void fetch(`/api/os/companies/${companyId}/team`, { signal: c.signal }).then(async r => { if (!r.ok) throw Error('Could not load the company team.'); return r.json(); }).then(b => { if (!c.signal.aborted) setPeople([...(b.members ?? []), ...(b.specialists ?? [])].filter(p => p.active)); }).catch(e => { if (!c.signal.aborted) setError(e.message); });
        return () => c.abort();
    }, [companyId]);
    const lines = (value: string) => value.split('\n').map(s => s.trim()).filter(Boolean);
    const agreement = () => workAgreementSchema.safeParse({ mode, role, level, assetIds, sources: lines(sources), ...(owner ? { assignedMemberId: owner } : {}), outcome, standard, threshold, maxPending, gates: lines(gates), targets: mode === 'ongoing' ? lines(targets) : [], ...(mode === 'repeating' ? { schedule } : {}) });
    const openCreated = (created: NonNullable<WorkDraft['created']>) => {
        if (created.kind === 'build') { onCancel(); wm.open('team', { payload: { companyId, jobId: created.id } }); }
        else if (created.kind === 'responsibility') { if (onResponsibility) onResponsibility(created.id); else onCancel(); }
        else onCreated(created.id);
    };
    const suggest = async () => {
        if (!companyId || outcome.trim().length < 10) { setError('Choose a company and describe the outcome in at least 10 characters.'); return; }
        setBusy(true); setError(''); const controller = new AbortController(); pending.current = controller;
        try {
            const res = await fetch('/api/os/work/propose', { method: 'POST', signal: controller.signal, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ companyId, request: outcome, timezone: schedule.timezone, level }) });
            const body = await res.json(); if (!res.ok) throw Error(body.error ?? 'Could not suggest an approach.');
            const next: WorkProposal = body.proposal; setProposal(next);
            setMode(draft?.mode ?? next.mode); setRole(initialRole ?? draft?.role ?? next.role);
            setOwner(initialAssignedMemberId ?? ((!initialRole || initialRole === next.role) ? next.assignedMemberId ?? '' : ''));
            setStandard(draft?.standard ?? next.standard); setGates(next.gates.join('\n')); setSources(old => [...new Set([...lines(old), ...next.sources])].join('\n'));
            if (next.schedule && next.schedule.kind !== 'once' && !draft?.schedule) setSchedule({ ...next.schedule, timezone: next.schedule.timezone ?? schedule.timezone, time: next.schedule.time ?? '09:00', ...(next.schedule.kind === 'weekly' && !next.schedule.weekdays?.length && next.schedule.weekday === undefined ? { weekdays: [1] } : {}) });
            setStep(1);
        } catch (e) { if (!controller.signal.aborted) setError(e instanceof Error ? e.message : 'Could not suggest an approach.'); }
        finally { setBusy(false); }
    };
    const manual = () => { const next = defaultWorkProposal({ id: companyId, name }, outcome); setProposal(next); setStandard(standard || next.standard); setGates(gates || next.gates.join('\n')); setStep(1); setError(''); };
    const submit = async () => {
        const parsed = agreement(); if (!parsed.success) { setError(parsed.error.issues[0].message); setStep(1); return; }
        setBusy(true); setError('');
        try {
            const response = await fetch('/api/os/work', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ companyId, draftTurnId, agreement: parsed.data }) });
            const body = await response.json(); if (!response.ok) throw Error(body.error ?? 'Could not create work.');
            window.dispatchEvent(new Event('nucleas:jobs-changed')); openCreated(body.created);
        } catch (e) { setError(e instanceof Error ? e.message : 'Could not create work.'); } finally { setBusy(false); }
    };
    if (draft?.created) return <div className="space-y-3"><h2 className="text-xl font-semibold">Work already prepared</h2><button className="ui-button-primary" onClick={() => openCreated(draft.created!)}>Open work</button></div>;
    if (draft?.submission) return <div className="space-y-3"><p>This agreement is being prepared. Reopen it shortly to see the result.</p><button className="ui-button" onClick={onCancel}>Back to work</button></div>;
    return <form noValidate className="give-work mx-auto max-w-3xl space-y-6" onSubmit={e => { e.preventDefault(); if(teamReview)return; if (step === 0) void suggest(); else if (step === 1) { const p = agreement(); if (!p.success) setError(p.error.issues[0].message); else { setError(''); setStep(2); } } else void submit(); }}>
        <header className="flex flex-wrap items-center justify-between gap-3"><h2 className="text-xl font-semibold">Give work</h2><button type="button" className="ui-button" disabled={busy || uploading} onClick={onCancel}>Cancel</button></header>
        <ol aria-label="Create work steps" className="work-steps">{['Describe outcome', 'Confirm approach', 'Prepare work'].map((label, i) => <li key={label} aria-current={i === step ? 'step' : undefined} className={i === step ? 'font-semibold text-primary' : 'text-text-secondary'}><span>{i + 1}</span>{label}</li>)}</ol>
        {step === 0 && <div className="space-y-5">
            {!initial && <label className="block text-sm">Company<select disabled={busy || uploading} value={companyId} onChange={e => { setCompanyId(e.target.value); setOwner(''); setPeople([]); setInventory(null); setTargets(''); setAssetIds([]); setProposal(null); setSources(''); }} className="ui-control mt-1 w-full"><option value="">Choose a company</option>{companies?.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>}
            <label className="block text-sm">What should {name}’s team achieve?<textarea data-voice-draft={companyId} autoFocus maxLength={3000} disabled={busy||teamReview} value={outcome} onChange={e => setOutcome(e.target.value)} className="ui-control mt-2 min-h-36 w-full" placeholder="For example: improve every casino review until it meets our quality standard, then revisit it after 30 days." /></label>
            <p className="text-sm text-text-secondary">Nucleas uses company guidance, connected systems and the active team to suggest an approach. You confirm it before work is created.</p>
            {companyId && !draft && enabled('team') && <TeamPlan onReview={setTeamReview} key={companyId} companyId={companyId} people={people} request={outcome} level={level} assetIds={assetIds} open={openCreated} disabled={busy||uploading}/>}
            <details><summary className="cursor-pointer text-sm">Files and model preference</summary><div className="mt-3 space-y-3"><WorkResources key={companyId} companyId={companyId} ids={assetIds} onChange={setAssetIds} onBusy={setUploading} /><label className="block text-sm">Model level<select className="ui-control ml-2" disabled={busy} value={level ?? ''} onChange={e => setLevel((e.target.value || undefined) as WorkAgreement['level'])}><option value="">Organization default</option>{['free', 'low', 'medium', 'high'].map(l => <option key={l} value={l}>{l}</option>)}</select></label></div></details>
        </div>}
        {step === 1 && <div className="space-y-5">
            {proposal && <div className="space-y-1"><p>{proposal.rationale}</p><p className="text-xs text-text-secondary">Based on: {proposal.context.join(', ')}{proposal.model ? ` · ${proposal.model}` : ''}{proposal.costMicros != null ? ` · $${(proposal.costMicros / 1e6).toFixed(3)}` : ''}{proposal.fallback ? ' · Suggested defaults; verify before continuing.' : ''}</p></div>}
            <div className="grid gap-4 sm:grid-cols-2"><label className="block text-sm">Owner’s field<select className="ui-control mt-1 w-full" value={role} onChange={e => { setRole(e.target.value as TeamRole); setOwner(''); }}>{TEAM_ROLES.filter(r => TEAM[r].active).map(r => <option key={r} value={r}>{TEAM[r].name}</option>)}</select></label><label className="block text-sm">Employee<select className="ui-control mt-1 w-full" value={owner} onChange={e => setOwner(e.target.value)}><option value="">{TEAM[role].name} lead</option>{people.filter(p => p.role === role).map(p => <option key={p.id} value={p.id}>{p.name}{p.specialty ? ' · ' + p.specialty : ''}</option>)}</select></label></div>
            <fieldset><legend className="mb-2 text-sm">How often?</legend><div className="flex flex-wrap gap-2">{([['once', 'One-off'], ['repeating', 'Repeating'], ['ongoing', 'Ongoing']] as const).map(([id, label]) => <button key={id} type="button" aria-pressed={mode === id} className={mode === id ? 'ui-button-primary' : 'ui-button'} onClick={() => setMode(id)}>{label}</button>)}</div></fieldset>
            {mode === 'repeating' && <ScheduleEditor value={schedule} onChange={setSchedule} allowOnce={false} />}
            <label className="block text-sm">What counts as done?<textarea maxLength={2000} value={standard} onChange={e => setStandard(e.target.value)} className="ui-control mt-1 min-h-24 w-full" /></label>
            {mode === 'ongoing' && <div className="space-y-3"><p className="text-sm text-text-secondary">An ongoing responsibility improves a defined collection of company pages. Pages that meet the standard rest for 30 days before reassessment.</p><button type="button" disabled={busy} className="ui-button" onClick={async () => { setBusy(true); setError(''); try { const res = await fetch('/api/os/work/inventory?companyId=' + companyId); const b = await res.json(); if (!res.ok) throw Error(b.error); setInventory(b); } catch (e) { setError((e as Error).message); } finally { setBusy(false); } }}>Choose from connected catalog</button>
                {inventory && <fieldset className="max-h-64 overflow-auto rounded-lg border border-border p-3"><legend>Company pages · {inventory.source}</legend>{inventory.targets.map(t => <label key={t.key} className="block py-2 text-sm"><input type="checkbox" checked={lines(targets).includes(t.url)} onChange={e => setTargets(old => (e.target.checked ? [...new Set([...lines(old), t.url])] : lines(old).filter(u => u !== t.url)).join('\n'))} /> {t.name} · {t.status}</label>)}</fieldset>}
                <label className="block text-sm">Target pages · one URL per line<textarea value={targets} onChange={e => setTargets(e.target.value)} className="ui-control mt-1 min-h-24 w-full" /></label>
                <label className="block text-sm">Mandatory checks · one per line<textarea value={gates} onChange={e => setGates(e.target.value)} className="ui-control mt-1 min-h-24 w-full" /></label>
                <div className="flex flex-wrap gap-4"><label className="text-sm">Quality threshold /100<input type="number" min="1" max="100" className="ui-control ml-2 w-20" value={threshold} onChange={e => setThreshold(Number(e.target.value))} /></label><label className="text-sm">Maximum pending reviews<input type="number" min="1" max="10" className="ui-control ml-2 w-20" value={maxPending} onChange={e => setMaxPending(Number(e.target.value))} /></label></div>
            </div>}
            {mode !== 'ongoing' && <details><summary className="cursor-pointer text-sm">Quality checks</summary><label className="mt-3 block text-sm">Mandatory checks · one per line<textarea value={gates} onChange={e => setGates(e.target.value)} className="ui-control mt-1 min-h-24 w-full" /></label></details>}
            <details><summary className="cursor-pointer text-sm">Sources and reference files</summary><div className="mt-3 space-y-3"><label className="block text-sm">Source links · one per line<textarea value={sources} onChange={e => setSources(e.target.value)} className="ui-control mt-1 min-h-20 w-full" /></label><WorkResources key={companyId} companyId={companyId} ids={assetIds} onChange={setAssetIds} onBusy={setUploading} /></div></details>
        </div>}
        {step === 2 && <div className="space-y-5"><h3 className="text-lg font-medium">{outcome}</h3><dl className="grid gap-3 text-sm sm:grid-cols-[140px_1fr]"><dt className="text-text-secondary">Company</dt><dd>{name}</dd><dt className="text-text-secondary">Owner</dt><dd>{people.find(p => p.id === owner)?.name ?? `${TEAM[role].name} lead`}</dd><dt className="text-text-secondary">Cadence</dt><dd>{mode === 'ongoing' ? `Ongoing · ${lines(targets).length} pages · 30-day rest after passing` : mode === 'once' ? 'One-off' : scheduleLabel(schedule)}</dd><dt className="text-text-secondary">Done means</dt><dd className="whitespace-pre-wrap">{standard}</dd><dt className="text-text-secondary">References</dt><dd>{assetIds.length} files · {lines(sources).length} source links</dd><dt className="text-text-secondary">Model level</dt><dd>{level ?? 'Organization default'}</dd></dl>
            <p className="rounded-lg border border-border p-4 text-sm">{mode === 'ongoing' ? 'Creates the responsibility for review. Confirm its budget and activate it in the next screen.' : 'Starts planning this assignment. Review the detailed plan and spending limit, then its sample result before a recurring schedule is enabled.'} Nothing publishes automatically.</p>
            <details><summary className="cursor-pointer text-sm">Quality checks and references</summary><ul className="mt-2 list-disc space-y-1 pl-5 text-sm">{lines(gates).map(g => <li key={g}>{g}</li>)}</ul><p className="mt-2 whitespace-pre-wrap break-all text-sm">{targets || sources}</p></details>
        </div>}
        {draft?.attachmentWarnings?.map((warning, i) => <ErrorMessage key={i} className="text-sm text-amber-300">{warning}</ErrorMessage>)}
        {error && <ErrorMessage className="text-red-400">{error}</ErrorMessage>}
        {!teamReview&&<footer className="sticky bottom-0 z-10 flex flex-wrap items-center justify-between gap-3 border-t border-border bg-background py-3">
            {step > 0 ? <button type="button" className="ui-button" disabled={busy || uploading} onClick={() => { setError(''); setStep(n => n - 1); }}>Back</button> : <button type="button" className="ui-button" disabled={busy || uploading || !companyId || outcome.trim().length < 10} onClick={manual}>Set up myself</button>}
            <button disabled={busy || uploading || !companyId} className="ui-button-primary">{busy ? 'Preparing…' : step === 0 ? 'Suggest approach' : step === 1 ? 'Review agreement' : 'Prepare work'}</button>
        </footer>}
    </form>;
}
