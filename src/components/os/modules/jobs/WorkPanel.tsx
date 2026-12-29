'use client';
import { askConfirm } from '@/lib/os/askConfirm';
import { goalLabel, jobState } from '@/lib/work/presentation';
import TalkItThrough from './TalkItThrough';
import DismissAttention from './DismissAttention';
import { needsErrorHelp } from '@/lib/os/fixError';

import { useEffect, useState } from 'react';
import SubmissionContactEditor from './SubmissionContactEditor';
import GoalScheduleEditor from './GoalScheduleEditor';
import { useWindowManager } from '@/hooks/os/useWindowManager';
import { TEAM, TEAM_ROLES, type TeamRole } from '@/lib/companies/teamRoles';
import { MANUAL_ONLY, PLATFORM_LABEL, platformsFor, type PublishPlatform } from '@/lib/publishing/config';
import { manualArtifact } from '@/lib/jobs/output';
import ResultReview from '../workspace/ResultReview';
import { PostConfirmed, withoutConfirmedPosts } from './publishing/confirmedPosts';
import type { DeliveryView } from '@/lib/publishing/engine';
import RunHistory from '../workspace/RunHistory';
import WorkSurface, { type WorkSection } from '../workspace/WorkSurface';
import WorkReferences from '../workspace/WorkReferences';
import { hasPostedReceipt } from '@/lib/work/presentation';
import { LiveExchange } from '../TeamEvidence';
import MarketingPlanEditor from './MarketingPlanEditor';
import ResponsibilityEditor from './ResponsibilityEditor';
import CasinoDiscoveryPanel from './CasinoDiscoveryPanel';
import DeliveryStepper from './publishing/DeliveryStepper';
import RemoveWorkResult from './RemoveWorkResult';
import RotationEditor from './publishing/RotationEditor';
import PublishingImagePicker from './publishing/PublishingImagePicker';
import PublishingJobBody, { loadPeople } from './publishing/PublishingJobBody';
import { NotifyPicker } from './publishing/Pickers';
import SubmittedSites from './SubmittedSites';
import { ownerOf, Approve, DesignSummary, OpportunityTracker, Questions, Results, RunBlock, SeoBriefEditor, csv, jobIsBusy, post, scheduleLabel, workCadence, workHeading } from './JobPrimitives';
import { memberName, memberOf, queueFor, type QueueItem } from './workQueue';
import { fetchJob } from './jobApi';
import { useReviewPresence } from '../office/useReviewPresence';
import { requestedRunNotice } from './runPresentation';
import { formatMicros } from '@/lib/utils/format';
import type { JobRunView, JobView } from '@/lib/jobs/jobs';

/**
 * One job, the same wherever it is opened: a sentence on where it stands, the next step, the result, a conversation
 * with its teammate, then Details (history, evidence, costs and settings, each setting saved as you change it).
 */

function Pill({ tone, children }: { tone: 'wait' | 'on' | 'off' | 'busy' | 'bad'; children: React.ReactNode }) {
    const cls = { wait: 'border-amber-400/40 text-amber-300', on: 'border-emerald-400/40 text-emerald-300', off: 'border-border text-text-secondary', busy: 'border-sky-400/40 text-sky-300', bad: 'border-red-400/40 text-red-300' }[tone];
    return <span className={`shrink-0 whitespace-nowrap rounded-full border px-2 py-0.5 text-[10px] ${cls}`}>{children}</span>;
}

// ---------- One job, opened ----------



function Segmented<T extends string>({ value, options, onChange, disabled, label }: { value: T; options: { value: T; label: string; title?: string }[]; onChange: (value: T) => void; disabled?: boolean; label: string }) {
    return (
        <div role="radiogroup" aria-label={label} className="flex w-full flex-wrap overflow-hidden rounded border border-border text-xs sm:inline-flex sm:w-auto">
            {options.map((option) => (
                <button key={option.value} type="button" role="radio" aria-checked={value === option.value} title={option.title} disabled={disabled} onClick={() => value !== option.value && onChange(option.value)}
                    className={`min-h-[36px] flex-1 px-2.5 py-1.5 disabled:cursor-not-allowed disabled:opacity-50 sm:min-h-0 sm:flex-none sm:py-1 ${value === option.value ? 'bg-primary text-[var(--nucleas-ink)]' : 'hover:bg-background-card'}`}>
                    {option.label}
                </button>
            ))}
        </div>
    );
}

function SettingRow({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
    return (
        <div className="flex flex-col gap-2 border-b border-border py-2.5 last:border-b-0 sm:flex-row sm:flex-wrap sm:items-center sm:gap-x-4 sm:gap-y-1">
            <div className="min-w-0 sm:min-w-[160px] sm:flex-1"><p className="text-sm">{label}</p>{hint ? <p className="text-[11px] text-text-secondary">{hint}</p> : null}</div>
            <div className="flex flex-wrap items-center gap-2">{children}</div>
        </div>
    );
}


function TodoTab({ job, focus, onChange, onViewRun, clearedPost }: { job: JobView; focus?: QueueItem['target']; onChange: (job: JobView) => void; onViewRun: (run: JobRunView) => void; clearedPost: boolean }) {
    const d = job.design;
    const publishing = d?.skill === 'social_publish';
    const reviewRun = (focus?.kind === 'run' ? job.runs.find(r => r.id === focus.id) : undefined) ?? job.runs.find(r => r.status === 'running') ?? job.runs[0];
    const previousResult = reviewRun?.status === 'running' ? job.runs.find(r => r.status !== 'running' && r.output) : undefined;
    const refresh = () => { void fetchJob(job.id).then((fresh) => { if (fresh) onChange(fresh); }); };
    // A publishing job being set up keeps its own step-by-step flow: approve, trial posts, switch on.
    if (publishing && ['proposed', 'testing', 'designing'].includes(job.status)) return <>
        {job.status === 'proposed' && <DesignSummary job={job} />}
        <PublishingJobBody job={job} onChange={onChange} />
    </>;
    const waiting = queueFor(job).length;
    const linkReview = d?.skill === 'link_building' && job.opportunities.length > 0
        && !(focus?.kind === 'run' && !job.opportunities.some(o => o.runId === focus.id));
    return (
        <div className="space-y-4">
            {job.planRetryAt ? <p className="text-sm">Planning paused while a model is unavailable. Your request is saved. Next check {new Date(job.planRetryAt).toLocaleString()}.</p> : job.waitingForPlanBudget ? <p className="text-sm">Planning will resume from the saved request when budget is available.</p> : job.status === 'designing' ? <p className="text-sm text-sky-400">{memberName(memberOf(job))} is looking into {job.companyName} and preparing a plan…</p> : null}
            {job.status === 'needs_answers' ? <Questions job={job} onChange={onChange} /> : null}
            {job.status === 'proposed' && d && !reviewRun ? <><DesignSummary job={job} />{job.canManage ? <Approve job={job} onChange={onChange} /> : <p className="text-xs text-text-secondary">A manager or administrator approves new jobs.</p>}</> : null}
            {d?.skill === 'link_building' && <SubmittedSites sites={job.submittedSites} />}
            {publishing ? <DeliveryStepper key={focus?.kind === 'delivery' ? focus.id : 'first'} job={job} focusId={focus?.kind === 'delivery' ? focus.id : undefined} onChange={onChange} /> : null}
            {linkReview && reviewRun && (reviewRun.status === 'running' || reviewRun.status === 'failed' && focus?.kind === 'run') ? <RunBlock job={job} run={reviewRun} onChange={onChange} onView={onViewRun} inlineResult /> : null}
            {linkReview ? <OpportunityTracker job={job} onChange={onChange} focusId={focus?.kind === 'opportunity' ? focus.id : undefined} runId={focus?.kind === 'run' ? focus.id : undefined} /> : publishing && reviewRun?.status === 'completed' && (clearedPost || (reviewRun === job.runs[0] && reviewRun.output?.records.some(r => r.values.status !== 'Posted' && hasPostedReceipt(job, r.values)))) ? (
                <div className="flex flex-wrap items-center gap-2 text-sm">
                    {!waiting && <span role="status">No posts waiting for you.</span>}
                    <button type="button" className="ui-button" onClick={() => onViewRun(reviewRun)}>View last run</button>
                </div>
            ) : reviewRun ? <ResultReview key={reviewRun.id} job={job} run={reviewRun} onChange={onChange} onEvidence={onViewRun} /> : null}
            {linkReview && reviewRun?.status==='failed' && focus?.kind!=='run' && <details className="text-sm"><summary className="cursor-pointer">Latest opportunity research · failed</summary><RunBlock job={job} run={reviewRun} onChange={onChange} onView={onViewRun} inlineResult /></details>}
            {previousResult && <button type="button" className="ui-button" onClick={() => onViewRun(previousResult)}>View previous result</button>}
            {job.status === 'proposed' && reviewRun && !['running', 'needs_review'].includes(reviewRun.status) && job.canManage ? <Approve job={job} onChange={onChange} recovery /> : null}
            {d?.skill === 'signature_outreach' ? <DeliveryStepper key={focus?.kind === 'delivery' ? focus.id : 'first'} job={job} focusId={focus?.kind === 'delivery' ? focus.id : undefined} onChange={() => refresh()} /> : null}
            {d?.skill === 'casino_discovery' ? <CasinoDiscoveryPanel job={job} onChange={refresh} /> : null}
            {d?.skill === 'seo_brief' ? <SeoBriefEditor job={job} /> : null}

            {!waiting && !reviewRun && !['designing', 'needs_answers', 'proposed', 'failed'].includes(job.status) ? (
                <p className="text-sm text-text-secondary">Nothing is waiting for you.{job.status === 'active' && job.nextRunAt ? ` Next run ${new Date(job.nextRunAt).toLocaleString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' })}.` : ''}</p>
            ) : null}
        </div>
    );
}

export function SettingsTab({ job, onChange }: { job: JobView; onChange: (job: JobView) => void }) {
    const [busy, setBusy] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [name, setName] = useState(job.design?.title ?? '');
    const wm = useWindowManager();
    const [employees, setEmployees] = useState<{ id: string; role: TeamRole; name: string; active: boolean }[]>([]);
    useEffect(() => { const c = new AbortController(); void fetch(`/api/os/companies/${job.companyId}/team`, { signal: c.signal }).then(r => r.ok ? r.json() : null).then(b => { if (b && !c.signal.aborted) setEmployees([...(b.members ?? []), ...(b.specialists ?? [])].filter(m => m.active)); }).catch(() => {}); return () => c.abort(); }, [job.companyId]);
    const [people, setPeople] = useState<{ userId: string; name: string }[]>([]);
    const view = job.publishing;
    useEffect(() => {
        if (!view) return;
        let cancelled = false;
        void loadPeople().then((list) => !cancelled && setPeople(list));
        return () => { cancelled = true; };
    }, [view]);
    const save = async (label: string, body: Record<string, unknown>) => {
        setBusy(label);
        setError(null);
        const res = await post(job.id, body).catch(() => ({ error: 'Could not save this change. Check your connection and try again.', job: undefined }));
        setBusy(null);
        if (res.error || !res.job) return setError(res.error ?? 'Could not save this change.');
        onChange(res.job);
        window.dispatchEvent(new Event('nucleas:jobs-changed'));
    };
    const assign = async (role: TeamRole, assignedMemberId?: string) => {
        setBusy('owner');
        setError(null);
        const res = await fetch(`/api/os/companies/${job.companyId}/team`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'assign', role, assignedMemberId, jobId: job.id }) }).catch(() => null);
        setBusy(null);
        if (!res?.ok) return setError('Could not change the owner.');
        const fresh = await fetchJob(job.id);
        if (fresh) onChange(fresh);
        window.dispatchEvent(new Event('nucleas:jobs-changed'));
    };
    const d = job.design;
    const can = job.canManage;
    const switchable = view?.source.type !== 'video' && ['ready', 'active', 'paused'].includes(job.status);
    const channelMode = (platform: PublishPlatform): 'auto' | 'manual' | 'off' => view?.channels.find((c) => c.platform === platform)?.mode ?? 'off';
    const setChannel = (platform: PublishPlatform, mode: 'auto' | 'manual' | 'off') => {
        if (!view) return;
        const next = platformsFor(view).flatMap((p) => {
            const current = p === platform ? mode : channelMode(p);
            return current === 'off' ? [] : [{ platform: p, mode: current }];
        });
        if (!next.length) return setError('Keep at least one place to post. Pause the job to stop it instead.');
        void save(`channel:${platform}`, { action: 'publishing_settings', settings: { channels: next } });
    };
    return (
        <div className="space-y-3">
            {d && <details><summary className="cursor-pointer text-sm font-medium">Full work brief</summary><DesignSummary job={job} /></details>}
            {view?.source.type !== 'video' && <ResponsibilityEditor job={job} onSaved={() => { void fetchJob(job.id).then(fresh => { if (fresh) onChange(fresh); }); }} />}
            {d?.skill === 'link_building' ? <SubmissionContactEditor job={job} onChange={onChange} /> : null}
            {d && !manualArtifact(d.skill) && d.skill !== 'social_publish' && <GoalScheduleEditor key={`${job.id}:${JSON.stringify(d.schedule)}`} job={job} onChange={onChange} />}
            <div className="rounded-lg border border-border px-3">
                {switchable ? (
                    <SettingRow label="Schedule & execution" hint={job.status === 'paused' ? 'Paused: nothing runs until you switch it on.' : job.publishing?.source.type === 'site' && job.publishing.source.publishedGames ? 'A publication starts drafting immediately. An hourly check catches missed events.' : d && d.schedule.kind !== 'once' ? `Runs ${scheduleLabel(d.schedule).toLowerCase()}.` : undefined}>
                        <Segmented label="Work enabled or paused" value={job.status === 'paused' ? 'paused' : 'on'} disabled={!can || busy !== null} options={[{ value: 'on', label: 'On' }, { value: 'paused', label: 'Paused' }]} onChange={(v) => void save('state', { action: v === 'paused' ? 'pause' : 'resume' })} />
                    </SettingRow>
                ) : null}
                {view ? platformsFor(view).map((platform) => {
                    const manualOnly = view.source.type === 'video' || MANUAL_ONLY.includes(platform);
                    const note = view.notes[platform];
                    return (
                        <SettingRow key={platform} label={platform === 'admin' ? 'Adding to the admin' : PLATFORM_LABEL[platform]} hint={note ?? (view.source.type === 'video' ? 'Review each approved video post before sending it.' : manualOnly ? 'No posting API: it always waits for you to post it.' : undefined)}>
                            <Segmented label={`${PLATFORM_LABEL[platform]} posting`} value={channelMode(platform)} disabled={!can || busy !== null}
                                options={[
                                    ...(manualOnly ? [] : [{ value: 'auto' as const, label: platform === 'admin' ? 'Add automatically' : 'Post automatically' }]),
                                    { value: 'manual' as const, label: 'Ask me first' },
                                    ...(platform === 'admin' ? [] : [{ value: 'off' as const, label: 'Off' }]),
                                ]}
                                onChange={(mode) => setChannel(platform, mode)} />
                        </SettingRow>
                    );
                }) : null}
                {d?.skill === 'link_building' ? <>
                    <SettingRow label="Link submissions" hint="Automatic applies to future approved, checked results. Supported free public forms are submitted once and checked for confirmation. Everything else comes back with a prepared package.">
                        <Segmented label="Link submission mode" value={job.linkBuilding?.submission ?? 'manual'} disabled={!can || busy !== null}
                            options={[{ value: 'manual', label: 'Let me submit' }, { value: 'automatic', label: 'Submit automatically when supported' }]}
                            onChange={submission => void save('link_submission', { action: 'link_building_settings', settings: { submission } })} />
                    </SettingRow>
                    <SettingRow label="Human review" hint="Only when needed: the bot does everything itself and brings you in only for a real human check (a CAPTCHA, a math question, a consent box) or a payment. Before each send: it also stops with the form filled in so you can check it, then you choose Continue.">
                        <Segmented label="Human review" value={job.linkBuilding?.review ?? 'needed'} disabled={!can || busy !== null}
                            options={[{ value: 'needed', label: 'Only when needed' }, { value: 'before_submit', label: 'Check each listing before it’s sent' }]}
                            onChange={review => void save('link_review', { action: 'link_building_settings', settings: { review } })} />
                    </SettingRow>
                    <SettingRow label="Listing cost" hint="Applies to future research. Paid listings show their verified price and terms; payments are always manual.">
                        <Segmented label="Listing cost scope" value={job.linkBuilding?.listings ?? 'free_only'} disabled={!can || busy !== null}
                            options={[{ value: 'free_only', label: 'Free listings only' }, { value: 'include_paid', label: 'Include paid listings' }]}
                            onChange={listings => void save('link_listings', { action: 'link_building_settings', settings: { listings } })} />
                    </SettingRow>
                </> : null}
                {!view && d && !manualArtifact(d.skill) && d.skill !== 'signature_outreach' && switchable ? (
                    <SettingRow label={d.skill === 'link_building' ? 'Approve recommendations' : 'When a run finishes'} hint={d.skill === 'link_building' ? 'Choose whether to review each recommendation first. Approved results follow the separate submission setting above. Failed checks always wait for you.' : 'Applies to later runs. Runs that fail a check always wait for you.'}>
                        <Segmented label="How results finish" value={job.completion ?? 'review'} disabled={!can || busy !== null} options={[{ value: 'review', label: 'Wait for my review' }, { value: 'automatic', label: d.skill === 'link_building' ? 'Approve when checks pass' : 'Count it automatically' }]} onChange={(v) => void save('completion', { action: 'completion', completion: v })} />
                    </SettingRow>
                ) : null}
                <SettingRow label="Accountable employee">
                    <select className="ui-control max-w-full" aria-label="Accountable employee" value={job.assignedMemberId ?? memberOf(job)} disabled={!can || busy !== null} onChange={e => { const employee = employees.find(p => p.id === e.target.value); void assign(employee?.role ?? e.target.value as TeamRole, employee?.id); }}>
                        {TEAM_ROLES.filter(r => TEAM[r].active).map(r => <option key={r} value={r}>{TEAM[r].name} lead</option>)}
                        {employees.map(m => <option key={m.id} value={m.id}>{m.name} · {TEAM[m.role].name}</option>)}
                    </select>
                </SettingRow>
                <SettingRow label="AI spending" hint={`${formatMicros(job.spentThisMonthMicros)} recorded this month. Only the organization's monthly AI budget limits new runs.`}>
                    {can && <button className="ui-button" onClick={() => wm.open('settings', { payload: { section: 'budgets' } })}>Manage AI budgets</button>}
                </SettingRow>
                {view ? (
                    <SettingRow label="Notify" hint="When a post or record needs a person.">
                        <NotifyPicker people={people.length ? people : view.notifyUserIds.map((userId) => ({ userId, name: '…' }))} value={view.notifyUserIds} disabled={!can || busy !== null} onChange={(next) => void save('notify', { action: 'publishing_settings', settings: { notifyUserIds: next } })} />
                    </SettingRow>
                ) : null}
                {d ? (
                    <SettingRow label="Name">
                        <form className="flex w-full items-center gap-2 sm:w-auto" onSubmit={(e) => { e.preventDefault(); if (name.trim() !== d.title) void save('rename', { action: 'rename', title: name }); }}>
                            <input className="ui-control h-8 w-full min-w-0 text-xs sm:w-56" value={name} maxLength={120} disabled={!can} aria-label="Work name" onChange={(e) => setName(e.target.value)} />
                            {name.trim() !== d.title ? <button type="submit" className="ui-button" disabled={busy !== null}>Save</button> : null}
                        </form>
                    </SettingRow>
                ) : null}
            </div>
            {view?.source.type === 'site' && view.source.rotation ? <RotationEditor jobId={job.id} canManage={can} /> : null}
            {view && view.source.type !== 'video' && !view.admin && can ? (
                <details className="rounded-lg border border-border p-3 text-sm">
                    <summary className="cursor-pointer">Image used when a post has none</summary>
                    <div className="mt-2"><PublishingImagePicker companyId={job.companyId} image={view.image ?? null} onBusy={() => {}} onChange={(image) => void save('image', { action: 'publishing_settings', settings: { imageId: image?.id ?? null } })} /></div>
                </details>
            ) : null}
            {busy ? <p className="text-xs text-text-secondary" role="status">Saving…</p> : null}
            {error ? <p role="alert" className="text-xs text-red-400">{error}</p> : null}
        </div>
    );
}

function HistoryTab({ job, onViewRun, onChange }: { job: JobView; onViewRun: (runId: string) => Promise<void>; onChange: (job: JobView) => void }) {
    const d = job.design;
    const done = job.runs.filter((r) => r.status === 'completed');
    const recent = job.publishing?.recent ?? [];
    const live = job.runs.some((r) => r.status === 'running');
    return (
        <div className="space-y-3 text-sm">
            <p className="text-xs text-text-secondary">
                {[job.lastRunAt ? `Last run ${new Date(job.lastRunAt).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}` : 'Not run yet',
                    job.status === 'active' && job.nextRunAt ? `next ${new Date(job.nextRunAt).toLocaleString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' })}` : null,
                    job.publishing?.postedThisWeek ? `${job.publishing.postedThisWeek} posted this week` : null,
                    `${formatMicros(job.spentThisMonthMicros)} spent this month`].filter(Boolean).join(' · ')}
            </p>
            {recent.length ? (
                <ul className="divide-y divide-border rounded-lg border border-border">
                    {recent.map((d2) => (
                        <li key={d2.id} className="flex items-center gap-2 px-3 py-2 text-xs">
                            <span className="w-16 shrink-0 text-text-secondary">{PLATFORM_LABEL[d2.platform]}</span>
                            <span className="min-w-0 flex-1 truncate">{d2.itemTitle}</span>
                            {d2.status === 'posted' ? (d2.postedUrl ? <a href={d2.postedUrl} target="_blank" rel="noreferrer" className="text-primary underline">View ↗</a> : <Pill tone="on">{d2.platform === 'admin' ? 'Added' : 'Posted'}</Pill>) : <Pill tone={d2.status === 'failed' ? 'bad' : 'off'}>{d2.status === 'skipped' ? 'Skipped' : 'Failed'}</Pill>}
                            {job.canManage && d2.status === 'skipped' && <RemoveWorkResult jobId={job.id} id={d2.id} kind="post" label={`${PLATFORM_LABEL[d2.platform]} ${d2.itemTitle}`} onChange={onChange} />}
                        </li>
                    ))}
                </ul>
            ) : null}
            <RunHistory jobId={job.id} updatedAt={job.updatedAt} onOpen={onViewRun} />
            <div className="divide-y divide-border rounded-lg border border-border">
                {job.teamLog?.length || live ? <details className="p-3" open={live}><summary className="cursor-pointer">How {memberName(memberOf(job))} worked on it</summary><div className="mt-2"><LiveExchange log={job.teamLog ?? []} live={live} /></div></details> : null}
                {d ? <details className="p-3"><summary className="cursor-pointer">The plan this job follows</summary><div className="mt-2"><DesignSummary job={job} /></div></details> : null}
                <details className="p-3"><summary className="cursor-pointer">What was asked for</summary><p className="mt-2 whitespace-pre-wrap text-text-secondary">{job.request}</p></details>
                {done.length && d ? <div className="p-3"><a className="ui-button" href={`data:text/csv;charset=utf-8,${encodeURIComponent(csv(d.fields, done))}`} download={`${d.title.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}.csv`}>Download results as CSV</a></div> : null}
            </div>
        </div>
    );
}

export default function WorkPanel({ job: source, focus, onChange, onFocusRun, embedded = false }: { embedded?: boolean; job: JobView; focus?: QueueItem['target']; onChange: (job: JobView) => void; onFocusRun?: (id: string) => void }) {
    const wm = useWindowManager();
    const [confirmed, setConfirmed] = useState<Map<string, DeliveryView>>(() => new Map());
    const job = withoutConfirmedPosts(source, confirmed);
    const [section, setSection] = useState<WorkSection>('result');
    const [viewRunId, setViewRunId] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [notice, setNotice] = useState('');
    const [resultRunId, setResultRunId] = useState<string>();
    const [requestedRunId, setRequestedRunId] = useState<string>();
    const resolved = focus?.kind === 'delivery' && focus.id && (confirmed.has(focus.id) || job.publishing?.recent.some(d => d.id === focus.id && d.status === 'posted'));
    const resultFocus = resultRunId ? { kind: 'run' as const, id: resultRunId } : resolved ? undefined : focus;
    const needsPerson = queueFor(job).some(item => !resultFocus || item.target.kind === resultFocus.kind && item.target.id === resultFocus.id);
    useReviewPresence(job.id, section !== 'settings' && needsPerson);
    const selectedRun = job.runs.find(r => r.id === viewRunId) ?? (resultFocus?.kind === 'run' ? job.runs.find(r => r.id === resultFocus.id) : undefined) ?? job.runs.find(r => r.status === 'running') ?? job.runs.find(r => r.status === 'needs_review') ?? job.runs[0];
    const changed = (next: JobView) => {
        const decided = job.runs.find(r => r.status === 'needs_review' && next.runs.some(n => n.id === r.id && ['completed', 'rejected'].includes(n.status)));
        if (decided) {
            const accepted = next.runs.find(r => r.id === decided.id)?.status === 'completed';
            setNotice(accepted ? `Decision saved.${next.nextRunAt ? ` Next scheduled run: ${new Date(next.nextRunAt).toLocaleString()}.` : ' The result remains available below.'}` : 'Result declined. The decision is recorded in history.');
        }
        onChange(next); window.dispatchEvent(new Event('nucleas:jobs-changed'));
    };
    const runNow = async () => {
        setBusy(true); setError(null);
        try {
            const res = await post(job.id, { action: 'run_now' });
            if (res.error || !res.job) throw Error(res.error ?? 'Could not start a run.');
            const newRunId = res.runId ?? res.job.runs.find(run => run.status === 'running')?.id;
            changed(res.job);
            if (!newRunId) throw Error('The server did not identify the requested run. Refresh to check its status before trying again.');
            setResultRunId(newRunId); setRequestedRunId(newRunId); setViewRunId(null); onFocusRun?.(newRunId);
            setNotice(''); setSection('result');
        }
        catch (e) { setError(e instanceof Error ? e.message : 'Could not start a run.'); } finally { setBusy(false); }
    };
    const missingProposal = job.status === 'proposed' && !job.design;
    const blockedPlan = (job.status === 'failed' || missingProposal) && job.runs.length === 0;
    const retryPlan = async () => {
        setBusy(true); setError(null); setNotice('');
        try {
            const res = await post(job.id, { action: 'retry_design' });
            if (res.error || !res.job) throw Error(res.error ?? 'Could not retry planning.');
            changed(res.job);
        } catch (e) { setError(e instanceof Error ? e.message : 'Could not retry planning.'); }
        finally { setBusy(false); }
    };
    const canRun = job.publishing?.source.type !== 'video' && job.canManage && ['ready', 'active'].includes(job.status) && job.deliveryRunnable && !jobIsBusy(job);
    const deleteWork = async () => {
        if (!await askConfirm('Delete this responsibility from active work? Future runs stop. Results and history are kept. A run already in progress may finish.', { confirm: 'Delete responsibility', danger: true })) return;
        setBusy(true); setError(null);
        try {
            const res = await post(job.id, { action: 'archive' });
            if (res.error || !res.job) throw Error(res.error ?? 'Could not delete this responsibility.');
            changed(res.job); setRequestedRunId(undefined);
            setNotice('Removed from active work. Future runs are stopped; results remain in History.');
        } catch (e) { setError(e instanceof Error ? e.message : 'Could not delete this responsibility.'); }
        finally { setBusy(false); }
    };
    const schedule = job.design?.schedule;
    const cadence = workCadence(job);
    const waiting = queueFor(job);
    const state = jobState(job, { asks: waiting.map(item => item.label), owner: job.ownerName ? job.ownerName.split(' ')[0] : 'The team' });
    const goal = job.design?.schedule?.kind === 'goal' ? job.goalProgress : undefined;
    // A stopped run already offers this conversation beside its reason.
    const latest = job.runs[0];
    const chatElsewhere = Boolean(latest && needsErrorHelp(latest, job.design?.skill));
    const runLabel = job.design?.skill === 'link_building' ? 'Research another opportunity' : latest?.status === 'failed' ? 'Try another run' : job.publishing ? 'Check now' : 'Run now';
    const runButton = canRun && <button type="button" className="ui-button" disabled={busy} onClick={() => void runNow()}>{busy ? 'Starting…' : runLabel}</button>;
    // Running it is the next step only when nothing has run yet, or nothing is left to act on for a link job.
    const runIsNext = !latest || (job.design?.skill === 'link_building' && !job.opportunities.some(o => ['approved', 'recommended'].includes(o.status)));
    const openRun = (run: JobRunView) => { setViewRunId(run.id); setSection('evidence'); };
    return <PostConfirmed.Provider value={post => {
        setConfirmed(previous => new Map(previous).set(post.id, post));
        setResultRunId(undefined);
        setNotice(post.platform === 'admin' ? 'Marked as added.' : `${PLATFORM_LABEL[post.platform]} marked as posted.`);
    }}>
    <WorkSurface embedded={embedded} title={workHeading(job)} company={job.companyName} owner={ownerOf(job)} onOwner={() => wm.open('desk', { payload: { role: memberOf(job), ...(job.ownerName ? { employeeName: job.ownerName } : {}), ...(job.assignedMemberId ? { assignedMemberId: job.assignedMemberId } : {}) } })}
        cadence={cadence} status={state} sentence={state.sentence} progress={goal && goal.target > 0 ? { completed: goal.completed, target: goal.target, label: goalLabel(job) } : undefined} section={section} onSection={setSection}
        chat={chatElsewhere ? undefined : <TalkItThrough key={job.id} jobId={job.id} name={ownerOf(job)} problem={false} />}
        actions={section === 'settings' && job.canManage && job.status !== 'archived' && <button type="button" className="ui-button-danger" disabled={busy} onClick={() => void deleteWork()}>Delete responsibility</button>}
        notice={<>{(notice || requestedRunId) && <p role="status" className="rounded-lg bg-primary/10 p-3 text-sm">{notice || requestedRunNotice(job.runs.find(run => run.id === requestedRunId))}</p>}{error && <p role="alert" className="text-red-400">{error}</p>}{job.error && job.error !== job.runs[0]?.error && <p role="alert" className="text-amber-300">{job.error}</p>}</>}
        result={<div className="space-y-4">
            {!job.design && job.workAgreement && <details className="space-y-2 text-sm"><summary>Agreed definition of done</summary>
                <p className="whitespace-pre-wrap">{job.workAgreement.standard}</p>
                {job.workAgreement.gates?.length > 0 && <ul className="list-disc pl-5">{job.workAgreement.gates.map((gate, i) => <li key={i}>{gate}</li>)}</ul>}
            </details>}
            {missingProposal && !!job.designIssues?.length && <details className="text-sm"><summary className="cursor-pointer">Why the approach needs repair</summary><ul className="list-disc pl-5">{job.designIssues.map((issue, i) => <li key={i}>{issue}</li>)}</ul></details>}
            {blockedPlan && <div className="space-y-2"><p className="text-sm">{missingProposal ? 'The saved approach could not be loaded. Rebuild it from the original request and answers.' : 'Planning stopped before a new plan was saved. Retry from the saved request and any previous answers.'}</p>{job.canManage ? <button type="button" className="ui-button-primary" disabled={busy} onClick={() => void retryPlan()}>{busy ? 'Restarting planning…' : 'Retry planning'}</button> : <p className="text-xs text-text-secondary">A manager or administrator can retry planning.</p>}</div>}

            {resultFocus?.kind === 'run' && !job.runs.some(r => r.id === resultFocus.id) ? <p role="alert">This linked run is not available. Open history or refresh to try again.</p> : <TodoTab job={job} focus={resultFocus} clearedPost={Boolean(resolved || confirmed.size) && !resultRunId} onChange={changed} onViewRun={openRun} />}
            <div className="flex flex-wrap items-center gap-3">{(error || ((job.error || job.status === 'failed') && !chatElsewhere)) && <TalkItThrough jobId={job.id} error={error || job.error || undefined} name={ownerOf(job)} canRetry={canRun} onChange={changed} />}
                {runIsNext && runButton}{!chatElsewhere && <DismissAttention job={job} onChange={changed} />}</div>
        </div>}
        evidence={<div className="space-y-5">
            {(schedule && schedule.kind !== 'once' || !runIsNext && runButton) && <div className="flex flex-wrap items-center gap-3">
                {schedule && schedule.kind !== 'once' && <p className="min-w-0 flex-1 text-sm text-text-secondary">Schedule {['ready', 'active'].includes(job.status) ? 'enabled' : job.status === 'paused' ? 'paused' : 'not enabled'}{job.nextRunAt && ['ready', 'active'].includes(job.status) ? ` · Next run ${new Date(job.nextRunAt).toLocaleString()}` : ''}</p>}
                {!runIsNext && runButton}</div>}
            {job.design?.skill === 'marketing_plan' && <details><summary className="cursor-pointer font-medium">Saved company marketing plan</summary><p className="my-3 text-sm text-text-secondary">This is the company’s saved strategy, not the output of the run shown above. A new run only replaces it after its result is accepted.</p><MarketingPlanEditor companyId={job.companyId} updatedAt={job.updatedAt} hideEmpty /></details>}{job.workAgreement && <WorkReferences companyId={job.companyId} agreement={job.workAgreement} />}
            {selectedRun && <><p className="text-sm text-text-secondary">{new Date(selectedRun.startedAt).toLocaleString()} · {selectedRun.status.replaceAll('_', ' ')}</p><Results job={job} run={selectedRun} view="evidence" onChange={changed} />{viewRunId && <details><summary className="cursor-pointer">Result from this run</summary><div className="mt-4"><Results job={job} run={selectedRun} view="content" /></div></details>}</>}
            {selectedRun && <button className="ui-button" onClick={() => { setResultRunId(selectedRun.id); setSection('result'); }}>Open this result</button>}
            {selectedRun?.editHistory?.length ? <details><summary className="cursor-pointer">Draft versions · {selectedRun.editHistory.length} retained revisions</summary><div className="mt-4 space-y-4">{selectedRun.editHistory.map(h => <details key={h.revision}><summary className="cursor-pointer text-sm">Version {h.revision} · replaced {new Date(h.editedAt).toLocaleString()}</summary><div className="mt-3"><Results job={job} run={{ ...selectedRun, output: h.output, review: h.review ?? null, issues: h.issues ?? [], quality: h.quality }} /></div></details>)}</div></details> : null}
            <HistoryTab job={job} onChange={changed} onViewRun={async id => { const res = await fetch(`/api/os/jobs/${job.id}?runId=${id}`, { cache: 'no-store' }); const body = await res.json(); if (!res.ok || !body.job) throw Error(body.error ?? 'Could not load this run.'); onFocusRun?.(id); changed(body.job); setViewRunId(id); }} />
        </div>}
        settings={<SettingsTab job={job} onChange={changed} />}
    /></PostConfirmed.Provider>;
}
