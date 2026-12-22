'use client';
import { useEffect, useRef, useState } from 'react';
import ErrorMessage from '@/components/os/errors/ErrorMessage';
import { useOsAuth } from '@/hooks/os/useOsAuth';
import { useWindowManager } from '@/hooks/os/useWindowManager';
import { TEAM, TEAM_ROLES, type TeamRole } from '@/lib/companies/teamRoles';
import type { Understanding } from '@/lib/jobs/understand-client';
import type { PublishPlan } from '@/lib/publishing/setup';
import { enabled } from '@/lib/voice/desktopActions';
import { workAgreementSchema, type WorkAgreement } from '@/lib/work/agreements';
import { teamRequest } from '@/lib/work/delegation';
import type { WorkDraft } from '@/lib/work/drafts';
import { defaultWorkProposal } from '@/lib/work/proposal';
import { useVoiceWorkspace } from '../../voice/VoiceWorkspace';
import { useOsCompanies } from '../CompaniesModule';
import { scheduleLabel, type JobView } from '../jobs/JobPrimitives';
import { useMarketingGeneration } from '../jobs/MarketingOverview';
import PublishPlanCard from '../jobs/publishing/PublishPlanCard';
import PublishingImagePicker, { type SocialImage } from '../jobs/publishing/PublishingImagePicker';
import LinkBuildingSetup from './LinkBuildingSetup';
import ScheduleEditor from './ScheduleEditor';
import TeamPlan from './TeamPlan';
import WorkResources from './WorkResources';

type Answers = Record<string, { option?: string; text?: string }>;
type Person = { id: string; role: TeamRole; active: boolean; name: string; specialty?: string };
type Inventory = { source: string; targets: { key: string; name: string; url: string; status: string }[] };
type Plan = Omit<Understanding, 'kind' | 'work'> & { kind: Understanding['kind'] | 'casino_discovery'; work: Understanding['work'] };

/** Jobs Nucleas already knows how to do from start to finish, offered to the company each one is for. */
const READY_MADE = [
    { kind: 'signature_outreach' as const, company: /tailnote/i, label: 'Tailnote signature spotlight', summary: 'Scout a growing company, create its branded signature with a blog promo, and prepare the screenshot and tagged social post for you to review. Runs Monday, Wednesday and Friday at 9 a.m. Central.' },
    { kind: 'casino_discovery' as const, company: /^(?:frugal\s*gambler)(?:\.club)?$/i, label: 'Casino / sports betting discovery', summary: 'Every three days, find new casinos and sports betting sites with their official details. You add each site once, and nothing is shared before that.' },
];
const lines = (value: string) => value.split('\n').map((s) => s.trim()).filter(Boolean);
const localZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
const sayError = (e: unknown, fallback: string) => (e instanceof Error ? e.message : fallback);

async function call<T>(url: string, body: unknown, signal?: AbortSignal): Promise<T> {
    const res = await fetch(url, { method: 'POST', signal, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const reply = (await res.json().catch(() => ({}))) as T & { error?: string };
    if (!res.ok) throw Error(reply.error ?? (res.status === 504 ? 'The server ran out of time (504). Try again.' : `The request failed (${res.status}).`));
    return reply;
}

/**
 * The one place work is given, on web and desktop: say what you want, read the plan Nucleas says back,
 * approve it once. Nucleas picks the kind of job, the owner, the schedule and what counts as done; each can be
 * changed under Change details. Only a real question, an outside delivery or a code change comes back for a decision
 * before the first result.
 */
export default function GiveWork({ companyId: initial, companyName, initialRole, initialAssignedMemberId, initialRequest, initialKind, onCancel, onCreated, onResponsibility, onInboxWatch, draft, draftTurnId }: {
    companyId?: string;
    companyName?: string;
    initialRole?: TeamRole;
    initialAssignedMemberId?: string;
    initialRequest?: string;
    /** Opened for one kind of job, such as link building from the marketing plan. */
    initialKind?: 'link_building';
    draft?: WorkDraft;
    draftTurnId?: string;
    onCancel?: () => void;
    onCreated: (id: string, job?: JobView) => void;
    onResponsibility?: (id: string) => void;
    /** Inbox rules are edited in Marketing's Inboxes. Marketing passes its own; everywhere else opens it. */
    onInboxWatch?: (brief: string) => void;
}) {
    const { companies } = useOsCompanies();
    const wm = useWindowManager();
    const auth = useOsAuth();
    const canManage = auth.isAdmin || auth.isManagerOrAdmin;
    const [companyId, setCompanyId] = useState(initial ?? draft?.companyId ?? '');
    const [request, setRequest] = useState(draft?.outcome ?? initialRequest ?? '');
    const [assetIds, setAssetIds] = useState<string[]>(draft?.assetIds ?? []);
    const [image, setImage] = useState<SocialImage | null>(null);
    const [level, setLevel] = useState<WorkAgreement['level']>(draft?.level);
    const [uploading, setUploading] = useState(false);
    const [plan, setPlan] = useState<Plan | null>(null);
    const [publish, setPublish] = useState<PublishPlan | null>(null);
    const [answers, setAnswers] = useState<Answers>({});
    const [direct, setDirect] = useState(initialKind === 'link_building');
    const [teamReview, setTeamReview] = useState(false);
    const [buildTitle, setBuildTitle] = useState('');
    const [busy, setBusy] = useState('');
    const [error, setError] = useState('');
    // The terms of the plan, filled in by Nucleas and changed under Change details.
    const [detailsOpen, setDetailsOpen] = useState(false);
    const [mode, setMode] = useState<WorkAgreement['mode']>('once');
    const [role, setRole] = useState<TeamRole>(initialRole ?? 'marketing');
    const [owner, setOwner] = useState('');
    const [standard, setStandard] = useState('');
    const [gates, setGates] = useState('');
    const [sources, setSources] = useState('');
    const [targets, setTargets] = useState('');
    const [threshold, setThreshold] = useState(85);
    const [maxPending, setMaxPending] = useState(3);
    const [completion, setCompletion] = useState<'review' | 'automatic'>('review');
    const [schedule, setSchedule] = useState<NonNullable<WorkAgreement['schedule']>>({ kind: 'weekly', weekdays: [1], time: '09:00', timezone: localZone() });
    const [scheduleUnsaid, setScheduleUnsaid] = useState(false);
    const [people, setPeople] = useState<Person[]>([]);
    const [inventory, setInventory] = useState<Inventory | null>(null);
    const pending = useRef<AbortController | null>(null);
    const heading = useRef<HTMLHeadingElement>(null);

    const name = companies?.find((c) => c.id === companyId)?.name ?? companyName ?? draft?.companyName ?? '';
    useVoiceWorkspace({ moduleId: 'work', companyId, companyName: name, section: plan ? 'plan' : 'request' }, 30);
    useEffect(() => () => pending.current?.abort(), []);
    useEffect(() => {
        if (!companyId) return;
        const c = new AbortController();
        void fetch(`/api/os/companies/${companyId}/team`, { signal: c.signal })
            .then(async (r) => { if (!r.ok) throw Error('Could not load the company team.'); return r.json(); })
            .then((b) => { if (!c.signal.aborted) setPeople([...(b.members ?? []), ...(b.specialists ?? [])].filter((p) => p.active)); })
            .catch((e) => { if (!c.signal.aborted) setError(e.message); });
        return () => c.abort();
    }, [companyId]);
    // The plan replaces the request on screen, so keyboard and screen-reader users are taken to it.
    const planned = Boolean(plan);
    useEffect(() => { if (planned) heading.current?.focus(); }, [planned]);

    const generation = useMarketingGeneration(companyId, name, (job) => finish(job), { approve: 'review', draftTurnId });
    const working = Boolean(busy) || generation.busy;
    const problem = error || generation.error;

    const reset = () => { setPlan(null); setPublish(null); setAnswers({}); setBuildTitle(''); setError(''); setDetailsOpen(false); };
    const clear = () => { reset(); setRequest(''); setImage(null); setAssetIds([]); setDirect(false); };
    function finish(job: JobView) { clear(); onCreated(job.id, job); }
    const openCreated = (created: NonNullable<WorkDraft['created']>) => {
        clear();
        if (created.kind === 'build') { onCancel?.(); wm.open('team', { payload: { companyId, jobId: created.id } }); }
        else if (created.kind === 'responsibility') { if (onResponsibility) onResponsibility(created.id); else { onCancel?.(); wm.open('work', { payload: { companyId, responsibilityId: created.id } }); } }
        else onCreated(created.id);
    };

    /** Fill the terms from the plan. What the person or the teammate's desk already settled always wins. */
    const show = (next: Plan) => {
        const w = next.work;
        const nextRole = initialRole ?? draft?.role ?? w.role;
        const said = draft?.schedule ?? (w.schedule && w.schedule.kind !== 'once' ? w.schedule : undefined);
        setMode(draft?.mode ?? w.mode);
        setRole(nextRole);
        setOwner(initialAssignedMemberId ?? (nextRole === w.role ? w.assignedMemberId ?? '' : ''));
        setStandard(draft?.standard ?? w.standard);
        setGates(w.gates.join('\n'));
        setSources(w.sources.join('\n'));
        setScheduleUnsaid(!said);
        if (said) setSchedule({ ...said, timezone: said.timezone ?? localZone(), time: said.time ?? '09:00', ...(said.kind === 'weekly' && !said.weekdays?.length && said.weekday === undefined ? { weekdays: [1] } : {}) });
        // The recommended answer is already picked, so agreeing takes one press.
        setAnswers(Object.fromEntries(next.questions.flatMap((q) => (q.recommended && q.options.some((o) => o.id === q.recommended) ? [[q.id, { option: q.recommended }]] : []))));
        setPlan(next);
    };

    const read = async (withAnswers?: Answers) => {
        if (working || uploading) return;
        if (!companyId || request.trim().length < 10) return setError('Choose a company and say what you want in at least 10 characters.');
        const controller = new AbortController();
        pending.current = controller;
        setError(''); setBuildTitle(''); setPublish(null);
        setBusy(withAnswers ? 'Updating the plan…' : 'Reading your request…');
        try {
            const { understanding } = await call<{ understanding: Understanding }>('/api/os/jobs/understand', {
                companyId, request, imageId: image?.id, level, timezone: localZone(),
                ...(withAnswers ? { answers: withAnswers, previous: { questions: plan?.questions ?? [] } } : {}),
            }, controller.signal);
            // Publishing has a plan of its own (what is watched, where each post goes), so it is ready to approve at once.
            if ((understanding.kind === 'social_publish' || understanding.kind === 'admin_publish') && !understanding.questions.length && !understanding.needs.some((n) => n.status === 'missing')) {
                setBusy('Preparing the plan…');
                const { plan: found } = await call<{ plan: PublishPlan | { kind: string } }>('/api/os/jobs/plan', { companyId, request: understanding.brief, kind: understanding.kind }, controller.signal);
                if (found?.kind !== 'social_publish') throw Error('Nucleas could not prepare a publishing plan for this. Try rewording it.');
                setPublish(found as PublishPlan);
            }
            show(understanding);
        } catch (e) {
            if (!controller.signal.aborted) setError(sayError(e, 'Nucleas could not read this request.'));
        } finally {
            setBusy('');
        }
    };
    // Work already described in Ask, by voice or by a teammate is read straight away.
    const first = useRef<typeof read | null>(read);
    useEffect(() => {
        if (!first.current) return;
        const described = draft && !draft.created && !draft.submission ? draft.outcome : initialRequest;
        if (!described || described.trim().length < 10 || !(initial ?? draft?.companyId) || (enabled('team') && teamRequest(described))) return;
        const timer = setTimeout(() => { const start = first.current; first.current = null; void start?.(); }, 0);
        return () => clearTimeout(timer);
        // Only what the box was opened with, once.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const byHand = () => {
        setError('');
        show({ kind: 'custom', kindLabel: '', understood: true, confidence: 1, summary: request.trim(), brief: request.trim(), needs: [], questions: [], canApprove: canManage, work: defaultWorkProposal({ id: companyId, name }, request) });
        setDetailsOpen(true);
    };
    const readyMade = (job: (typeof READY_MADE)[number]) => show({ kind: job.kind, kindLabel: job.label, understood: true, confidence: 1, summary: job.summary, brief: job.summary, needs: [], questions: [], canApprove: canManage, work: defaultWorkProposal({ id: companyId, name }, job.summary) });

    const approve = async () => {
        if (!plan || working) return;
        setError('');
        const { kind } = plan;
        if (kind === 'inbox_watch' || kind === 'digest') {
            const brief = plan.brief;
            clear();
            if (onInboxWatch) onInboxWatch(brief);
            else wm.open('marketing', { payload: { companyId, view: 'inboxes', watchBrief: brief } });
            return;
        }
        if (kind === 'marketing_plan') return void generation.generate();
        const understanding = { kind, summary: plan.summary, brief: plan.brief, needs: plan.needs };
        const agreed = kind === 'custom' ? workAgreementSchema.safeParse({
            mode, role, level, assetIds, outcome: request, standard, threshold, maxPending, gates: lines(gates), sources: lines(sources),
            ...(owner ? { assignedMemberId: owner } : {}), ...(plan.work.deliverOutside ? { deliverOutside: true } : {}),
            targets: mode === 'ongoing' ? lines(targets) : [], ...(mode === 'repeating' ? { schedule } : {}),
        }) : null;
        if (agreed && !agreed.success) { setDetailsOpen(true); return setError(agreed.error.issues[0].message); }
        setBusy('Starting…');
        try {
            if (agreed?.success && plan.canApprove) {
                const { created } = await call<{ created: NonNullable<WorkDraft['created']> }>('/api/os/work', { companyId, draftTurnId, agreement: agreed.data, understanding, approve: completion });
                window.dispatchEvent(new Event('nucleas:jobs-changed'));
                openCreated(created);
            } else {
                // Ready-made jobs, and work a manager still has to approve.
                const { job } = await call<{ job: JobView }>('/api/os/jobs', { companyId, draftTurnId, level, request, understanding, ...(kind === 'custom' ? {} : { template: kind, approve: 'review' }) });
                window.dispatchEvent(new Event('nucleas:jobs-changed'));
                finish(job);
            }
        } catch (e) {
            setError(sayError(e, 'Could not start this work.'));
        } finally {
            setBusy('');
        }
    };
    const planCapability = async () => {
        if (!plan || working) return;
        setBusy('Planning what is missing…'); setError('');
        try {
            const { title } = await call<{ title: string }>('/api/os/jobs/capability-build', { companyId, brief: plan.brief, missing: plan.needs.filter((n) => n.status === 'missing').map((n) => `${n.label} — ${n.detail}`.slice(0, 500)) });
            setBuildTitle(title);
        } catch (e) { setError(sayError(e, 'Could not plan what is missing.')); }
        finally { setBusy(''); }
    };

    if (draft?.created) return <div className="space-y-3"><h2 className="text-xl font-semibold">This work has already started</h2><button className="ui-button-primary" onClick={() => openCreated(draft.created!)}>Open work</button></div>;
    if (draft?.submission) return <div className="space-y-3"><p>This work is being prepared. Reopen it shortly to see the result.</p>{onCancel && <button className="ui-button" onClick={onCancel}>Back to work</button>}</div>;

    const ownerName = people.find((p) => p.id === owner)?.name ?? people.find((p) => p.role === role)?.name;
    const cadence = mode === 'once' ? 'Once' : mode === 'repeating' ? scheduleLabel(schedule) : `Until each page meets the standard (${lines(targets).length} page${lines(targets).length === 1 ? '' : 's'} chosen)`;
    const open = plan?.questions.filter((q) => !answers[q.id]?.option && !answers[q.id]?.text?.trim()) ?? [];
    const missing = plan?.needs.filter((n) => n.status === 'missing') ?? [];
    const setUp = plan?.needs.filter((n) => n.status === 'action') ?? [];
    const ready = plan?.needs.filter((n) => n.status === 'ready') ?? [];
    const custom = plan?.kind === 'custom';
    const code = custom && mode === 'once' && (role === 'engineering' || role === 'design');
    const offered = READY_MADE.filter((job) => job.company.test(name.trim()));

    const files = <WorkResources key={companyId} companyId={companyId} ids={assetIds} onChange={setAssetIds} onBusy={setUploading} />;
    const levels = <label className="block text-sm">Model level<select className="ui-control ml-2" disabled={working} value={level ?? ''} onChange={(e) => setLevel((e.target.value || undefined) as WorkAgreement['level'])}><option value="">Organization default</option>{['free', 'low', 'medium', 'high'].map((l) => <option key={l} value={l}>{l}</option>)}</select></label>;
    const problems = <>
        {draft?.attachmentWarnings?.map((warning, i) => <ErrorMessage key={i} className="text-sm text-amber-300">{warning}</ErrorMessage>)}
        {problem ? <ErrorMessage className="text-sm text-red-400">{problem}</ErrorMessage> : null}
    </>;

    return <section className="give-work mx-auto w-full max-w-3xl space-y-5" aria-busy={working}>
        <header className="flex flex-wrap items-center justify-between gap-3">
            <h2 ref={heading} tabIndex={-1} className="text-xl font-semibold outline-none">{plan ? 'Here’s the plan' : direct ? 'Link building' : 'Give work'}</h2>
            {onCancel && <button type="button" className="ui-button" disabled={working || uploading} onClick={onCancel}>Cancel</button>}
        </header>

        {!initial && !plan && <label className="block text-sm">Company<select disabled={working || uploading} value={companyId} onChange={(e) => { setCompanyId(e.target.value); setPeople([]); setInventory(null); setTargets(''); setAssetIds([]); setImage(null); }} className="ui-control mt-1 w-full"><option value="">Choose a company</option>{companies?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>}

        {direct && !plan ? (companyId ? <LinkBuildingSetup key={companyId} companyId={companyId} level={level} onCreated={finish} onBack={() => setDirect(false)} /> : null) : null}

        {!plan && !direct ? <form noValidate className="space-y-5" onSubmit={(e) => { e.preventDefault(); if (!teamReview) void read(); }}>
            <label className="block text-sm">What should Nucleas do{name ? ` for ${name}` : ''}?
                <textarea data-voice-draft={companyId} autoFocus={Boolean(onCancel)} maxLength={6000} disabled={working || teamReview} value={request} onChange={(e) => setRequest(e.target.value)}
                    onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); if (!teamReview) void read(); } }}
                    className="ui-control mt-2 min-h-28 w-full" placeholder="For example: every Monday, report last week’s ad revenue for each site." />
            </label>
            {companyId && !draft && enabled('team') && <TeamPlan onReview={setTeamReview} key={companyId} companyId={companyId} people={people} request={request} level={level} assetIds={assetIds} open={openCreated} disabled={working || uploading} />}
            {offered.length > 0 && !teamReview && <div className="flex flex-wrap items-center gap-2 text-sm"><span className="text-text-secondary">Ready-made:</span>{offered.map((job) => <button key={job.kind} type="button" className="ui-button" disabled={working} onClick={() => readyMade(job)}>{job.label}</button>)}</div>}
            {companyId && !teamReview && <details><summary className="cursor-pointer text-sm">Add files, an image or a model level{assetIds.length || image ? ` · ${assetIds.length + (image ? 1 : 0)} added` : ''}</summary>
                <div className="mt-3 space-y-4">{files}<div><p className="mb-1 text-sm">Image for a social post</p><PublishingImagePicker key={companyId} companyId={companyId} image={image} onChange={setImage} onBusy={setUploading} /></div>{levels}</div>
            </details>}
            {problems}
            {!teamReview && <div className="flex flex-wrap items-center gap-3">
                <button className="ui-button-primary" disabled={working || uploading || !companyId || request.trim().length < 10}>{busy || 'See the plan'}</button>
                <button type="button" className="ui-button" disabled={working || uploading || !companyId || request.trim().length < 10} onClick={byHand}>Fill it in myself</button>
                <span className="text-xs text-text-secondary">Nothing starts until you approve the plan.</span>
            </div>}
        </form> : null}

        {plan ? <div className="ui-card space-y-5 p-4">
            <div className="space-y-2">
                <p className="text-xs text-text-secondary">{[name, plan.kindLabel && !custom ? plan.kindLabel : ''].filter(Boolean).join(' · ')}</p>
                <p className="leading-relaxed">{plan.summary}</p>
                {!plan.understood || plan.confidence < 0.7 ? <p className="text-sm text-amber-300">{plan.understood ? 'Nucleas is not sure it read this right.' : 'This is a guess from your wording.'} Check it before you approve.</p> : null}
            </div>

            {custom && !plan.questions.length ? <dl className="grid gap-x-4 gap-y-2 text-sm sm:grid-cols-[110px_1fr]">
                <dt className="text-text-secondary">Who</dt><dd>{ownerName ? `${ownerName} (${TEAM[role].name})` : `${TEAM[role].name} lead`}</dd>
                <dt className="text-text-secondary">How often</dt><dd>{cadence}{mode === 'repeating' && scheduleUnsaid ? <span className="text-amber-300"> (a suggestion, since you did not say when)</span> : null}</dd>
                <dt className="text-text-secondary">Done when</dt><dd className="whitespace-pre-wrap">{standard}</dd>
            </dl> : null}

            {setUp.length || missing.length ? <div className="space-y-1 text-sm">
                <h3 className="font-medium">What it still needs</h3>
                <ul className="space-y-1">{[...missing, ...setUp].map((n, i) => <li key={i}><span className={n.status === 'missing' ? 'text-red-300' : 'text-amber-300'}>{n.label}</span>{n.status === 'missing' ? ' (Nucleas cannot do this yet)' : ''}{n.detail ? <span className="text-text-secondary">: {n.detail}</span> : null}</li>)}</ul>
            </div> : null}
            {assetIds.length > 0 && !custom ? <p className="text-sm text-amber-300">This kind of job does not use the reference files you added.</p> : null}
            {image && !publish && !plan.questions.length ? <p className="text-sm text-amber-300">The image you added is only used for social posts, so this job will not use it.</p> : null}

            {plan.questions.length ? <div className="space-y-4">
                {plan.questions.map((q) => <fieldset key={q.id} className="space-y-2">
                    <legend className="text-sm font-medium">{q.question}</legend>
                    {q.why ? <p className="text-xs text-text-secondary">{q.why}</p> : null}
                    <div className="flex flex-wrap gap-2">{q.options.map((o) => <button key={o.id} type="button" aria-pressed={answers[q.id]?.option === o.id} className={answers[q.id]?.option === o.id ? 'ui-button-primary' : 'ui-button'} onClick={() => setAnswers((a) => ({ ...a, [q.id]: { option: o.id } }))}>{o.label}{q.recommended === o.id ? ' (recommended)' : ''}</button>)}</div>
                    <input className="ui-control w-full text-sm" placeholder="Or answer in your own words" value={answers[q.id]?.text ?? ''} onChange={(e) => setAnswers((a) => ({ ...a, [q.id]: { text: e.target.value } }))} aria-label={`Answer: ${q.question}`} />
                </fieldset>)}
                {problems}
                <div className="flex flex-wrap gap-2">
                    <button type="button" className="ui-button-primary" disabled={working || open.length > 0} onClick={() => void read(answers)}>{busy || 'Use these answers'}</button>
                    <button type="button" className="ui-button" disabled={working} onClick={reset}>Change the request</button>
                </div>
            </div> : missing.length ? <div className="space-y-3">
                {problems}
                {buildTitle ? <p role="status" className="text-sm">Review “{buildTitle}” in Building. Once it ships, give this work again.</p> : null}
                <div className="flex flex-wrap gap-2">
                    {!buildTitle && <button type="button" className="ui-button-primary" disabled={working} onClick={() => void planCapability()}>{busy || 'Plan what is missing'}</button>}
                    <button type="button" className="ui-button" disabled={working} onClick={reset}>Change the request</button>
                </div>
            </div> : publish ? <PublishPlanCard initialImage={image} companyId={companyId} draftTurnId={draftTurnId} request={plan.brief} plan={publish} onCreated={finish} onCancel={reset} />
            : plan.kind === 'link_building' ? <LinkBuildingSetup companyId={companyId} suggested={plan.work.schedule} draftTurnId={draftTurnId} level={level} onCreated={finish} onBack={reset} />
            : <div className="space-y-5">
                {custom && mode === 'ongoing' ? <div className="space-y-3">
                    <p className="text-sm text-text-secondary">Choose the company pages to improve. Pages that meet the standard rest for 30 days before they are checked again.</p>
                    <button type="button" disabled={working} className="ui-button" onClick={async () => {
                        setBusy('Loading pages…'); setError('');
                        try { const res = await fetch(`/api/os/work/inventory?companyId=${companyId}`); const b = await res.json(); if (!res.ok) throw Error(b.error); setInventory(b); }
                        catch (e) { setError(sayError(e, 'Could not load the company’s pages.')); } finally { setBusy(''); }
                    }}>Choose from connected catalog</button>
                    {inventory && <fieldset className="max-h-64 overflow-auto rounded-lg border border-border p-3"><legend>Company pages · {inventory.source}</legend>{inventory.targets.map((t) => <label key={t.key} className="block py-2 text-sm"><input type="checkbox" checked={lines(targets).includes(t.url)} onChange={(e) => setTargets((old) => (e.target.checked ? [...new Set([...lines(old), t.url])] : lines(old).filter((u) => u !== t.url)).join('\n'))} /> {t.name} · {t.status}</label>)}</fieldset>}
                    <label className="block text-sm">Pages to improve · one URL per line<textarea value={targets} onChange={(e) => setTargets(e.target.value)} className="ui-control mt-1 min-h-24 w-full" /></label>
                </div> : null}

                {custom ? <details open={detailsOpen} onToggle={(e) => setDetailsOpen(e.currentTarget.open)}>
                    <summary className="cursor-pointer text-sm">Change details</summary>
                    <div className="mt-3 space-y-4">
                        <div className="grid gap-4 sm:grid-cols-2">
                            <label className="block text-sm">Team<select className="ui-control mt-1 w-full" value={role} onChange={(e) => { setRole(e.target.value as TeamRole); setOwner(''); }}>{TEAM_ROLES.filter((r) => TEAM[r].active).map((r) => <option key={r} value={r}>{TEAM[r].name}</option>)}</select></label>
                            <label className="block text-sm">Employee<select className="ui-control mt-1 w-full" value={owner} onChange={(e) => setOwner(e.target.value)}><option value="">{TEAM[role].name} lead</option>{people.filter((p) => p.role === role).map((p) => <option key={p.id} value={p.id}>{p.name}{p.specialty ? ` · ${p.specialty}` : ''}</option>)}</select></label>
                        </div>
                        <fieldset><legend className="mb-2 text-sm">How often?</legend><div className="flex flex-wrap gap-2">{([['once', 'Once'], ['repeating', 'Repeating'], ['ongoing', 'Until pages meet a standard']] as const).map(([id, label]) => <button key={id} type="button" aria-pressed={mode === id} className={mode === id ? 'ui-button-primary' : 'ui-button'} onClick={() => setMode(id)}>{label}</button>)}</div></fieldset>
                        {mode === 'repeating' && detailsOpen ? <ScheduleEditor value={schedule} onChange={(next) => { setSchedule(next); setScheduleUnsaid(false); }} allowOnce={false} /> : null}
                        <label className="block text-sm">What counts as done?<textarea maxLength={2000} value={standard} onChange={(e) => setStandard(e.target.value)} className="ui-control mt-1 min-h-24 w-full" /></label>
                        <label className="block text-sm">Checks every result must pass · one per line<textarea value={gates} onChange={(e) => setGates(e.target.value)} className="ui-control mt-1 min-h-24 w-full" /></label>
                        {mode === 'ongoing' ? <div className="flex flex-wrap gap-4"><label className="text-sm">Quality threshold /100<input type="number" min="1" max="100" className="ui-control ml-2 w-20" value={threshold} onChange={(e) => setThreshold(Number(e.target.value))} /></label><label className="text-sm">Most results waiting for you at once<input type="number" min="1" max="10" className="ui-control ml-2 w-20" value={maxPending} onChange={(e) => setMaxPending(Number(e.target.value))} /></label></div>
                            : !code ? <label className="block text-sm">When a run finishes<select className="ui-control mt-1 w-full" value={completion} onChange={(e) => setCompletion(e.target.value as typeof completion)}><option value="review">I review each result</option><option value="automatic">Complete automatically when every check passes</option></select></label> : null}
                        <label className="block text-sm">Source links · one per line<textarea value={sources} onChange={(e) => setSources(e.target.value)} className="ui-control mt-1 min-h-20 w-full" /></label>
                        {files}
                        {levels}
                        <p className="text-xs text-text-secondary">{plan.work.rationale} Based on: {plan.work.context.join(', ')}{plan.work.model ? ` · read by ${plan.work.model}` : ''}.{ready.length ? ` Already in place: ${ready.map((n) => n.label).join(', ')}.` : ''}</p>
                    </div>
                </details> : null}

                {problems}
                <div className="space-y-2">
                    <div className="flex flex-wrap gap-2">
                        <button type="button" className="ui-button-primary" disabled={working || uploading} onClick={() => void approve()}>{busy || (generation.busy ? 'Starting…' : plan.kind === 'inbox_watch' || plan.kind === 'digest' ? 'Set up the inbox rule' : plan.canApprove === false ? 'Send to a manager to approve' : 'Approve and start')}</button>
                        <button type="button" className="ui-button" disabled={working || uploading} onClick={reset}>Change the request</button>
                    </div>
                    <p className="text-xs text-text-secondary">{plan.kind === 'inbox_watch' || plan.kind === 'digest' ? 'Opens the rule with your request filled in, ready to save.'
                        : plan.canApprove === false ? 'A manager sees this plan in Needs you.'
                        : code ? 'You check the code plan before anything is built.'
                        : custom && mode === 'ongoing' ? 'Next, set its monthly budget and turn it on.'
                        : plan.work.deliverOutside && custom ? 'You check where the result will go before anything leaves Nucleas.'
                        : plan.kind === 'marketing_plan' || (custom && mode === 'once') ? 'Nucleas starts now and brings you the result. Nothing is published.'
                        : 'Nucleas starts now and brings you a first result. It repeats once you accept that one. Nothing is published before then.'}</p>
                </div>
            </div>}
            {!custom && !working && !plan.questions.length && request.trim().length >= 10 ? <button type="button" className="text-xs text-text-secondary underline" onClick={() => { setPublish(null); setPlan({ ...plan, kind: 'custom', needs: [] }); }}>Not this kind of job? Have the team plan it from your words instead</button> : null}
        </div> : null}
    </section>;
}
