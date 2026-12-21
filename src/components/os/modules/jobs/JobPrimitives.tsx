'use client';
import TalkItThrough from './TalkItThrough';
import DismissAttention from './DismissAttention';
import { needsErrorHelp } from '@/lib/os/fixError';
import { resultDecision } from '@/lib/work/presentation';
import IdeChatMarkdown from '@/components/ide/IdeChatMarkdown';
import ContentQualityDetails from '../ContentQualityDetails';

import { TEAM } from '@/lib/companies/teamRoles';
import { useUndo } from '@/hooks/os/useUndo';
import { askText } from '@/lib/os/askText';
import { useEffect, useState } from 'react';
import Modal from '@/components/ui/Modal';
import BrandVoiceResult from './BrandVoiceResult';
import { manualArtifact } from '@/lib/jobs/output';
import { redditPostFromRecord, subredditSubmitUrl } from '@/lib/jobs/redditPost';
import { costSummary, type ModelStep } from '@/lib/jobs/modelPath';
import { failedRunSummary } from './runPresentation';
import type { PublishingView } from '@/lib/publishing/engine';
import { linkNeedsAction } from './linkAttention';
import { memberName, memberOf } from './workQueue';

// ---------- Types (mirror the server's JobView) ----------

export type JobStatus = 'designing' | 'needs_answers' | 'proposed' | 'testing' | 'ready' | 'active' | 'paused' | 'done' | 'rejected' | 'archived' | 'failed';

interface JobField {
    key: string;
    label: string;
    type: string;
    required: boolean;
    description: string;
}

interface JobQuestion {
    id: string;
    question: string;
    why: string;
    options: { id: string; label: string; detail: string }[];
    recommended?: string;
}

interface JobDesign {
    skill?: 'signature_outreach' | 'casino_discovery' | 'link_building' | 'seo_brief' | 'marketing_plan' | 'brand_voice' | 'social_media' | 'ai_citations' | 'property_overview' | 'social_publish';
    title: string;
    category: string;
    instructions: string;
    fields: JobField[];
    sourcePolicy: string;
    delivery: { method: string; detail: string; setupSteps: string[] };
    schedule: import('@/lib/jobs/schema').JobSchedule;
    recordsPerRun: number;
    safeguards: string[];
    recommendedCompletion: 'review' | 'automatic';
    findings: string[];
    questions: JobQuestion[];
}

type LinkOpportunityStatus = 'recommended' | 'saved' | 'approved' | 'rejected' | 'submitted' | 'live' | 'submission_rejected' | 'removed' | 'expired' | 'nonexistent';
export interface LinkOpportunityView {
    submission?: import('@/lib/jobs/linkSettings').LinkSubmissionView;
    previousSubmissions?: import('@/lib/jobs/linkSettings').PreviousLinkSubmissionView[];
    id: string;
    runStartedAt?: string;
    runId: string;
    status: LinkOpportunityStatus;
    opportunityUrl: string;
    targetUrl: string | null;
    liveLinkUrl: string | null;
    values: Record<string, unknown>;
    sources: string[];
    note: string | null;
    submittedAt: string | null;
    lastVerifiedAt: string | null;
    nextVerificationAt: string | null;
    verificationMessage: string | null;
    indexedAt?: string | null;
    updatedAt: string;
}

export interface JobRunView {
    /** The stop reason in plain English, written once by AI when someone first views the failed run. */
    plainReason?: string | null;
    outcomeKind?: 'research_progress';
    editorRevision?: number;
    editHistory?: ({ revision: number; output: NonNullable<JobRunView['output']>; editedAt: string } & Pick<JobRunView, 'issues' | 'review' | 'quality'>)[];
    quality?: import('@/lib/ai/research/contentQuality').ContentQuality;
    adminDraftLinks?: string[];
    id: string;
    dryRun: boolean;
    status: 'running' | 'needs_review' | 'completed' | 'rejected' | 'failed';
    attempt: number;
    startedAt: string;
    finishedAt: string | null;
    heartbeatAt: string | null;
    progress: string[];
    progressState: { stage: 'preparing' | 'researching' | 'validating' | 'reviewing' | 'saving' | 'complete'; label: string; percent: number; updatedAt: string };
    output: { records: { values: Record<string, unknown>; sources: string[] }[]; summary: string; gaps: string[] } | null;
    issues: { record: number; field?: string; problem: string }[];
    review: { verdict: 'pass' | 'fail'; notes: string; model: string } | null;
    costMicros: number;
    researchProgress?: { discovered?: number; opened?: number; recalled?: number; needsCheck?: number; verified?: number; searchDown?: boolean };
    modelPath?: ModelStep[];
    costUnknown?: boolean;
    error: string | null;
}

export interface JobView {
    attentionDismissed?: boolean;
    attentionRunToken?: string;
    responsibilityId?: string;
    assignedMemberId?: string;
    ownerName?: string;
    workAgreement?: import('@/lib/work/agreements').WorkAgreement;
    teamRole?: import('@/lib/companies/teamRoles').TeamRole;
    teamAdvice?: import('@/lib/companies/teamConsult').MemberAdvice[];
    teamLog?: (import('@/lib/companies/teamConsult').TeamEvent & { at: string })[];
    id: string;
    companyId: string;
    projectId: string | null;
    companyName: string;
    companySubreddit?: string | null;
    status: JobStatus;
    request: string;
    design: JobDesign | null;
  designIssues?: string[];
    answers: Record<string, { option?: string; text?: string }>;
    completion: 'review' | 'automatic' | null;
    linkBuilding?: import('@/lib/jobs/linkSettings').LinkBuildingSettings;
    submissionContact?: import('@/lib/submissions/contact').SubmissionContact;
    level: 'free' | 'low' | 'medium' | 'high' | null;
    spentThisMonthMicros: number;
    deliveryLabel: string | null;
    deliveryRunnable: boolean;
    waitingForPlanBudget?: boolean;
    createdAt: string;
    updatedAt: string;
    lastRunAt: string | null;
    nextRunAt: string | null;
    goalProgress?: { completed:number; pending:number; waiting?:number; target:number; due:number; periodStart:string; periodEnd:string; canStart:boolean };
    error: string | null;
    runs: JobRunView[];
    canManage: boolean;
    opportunities: LinkOpportunityView[];
    submittedSites?: import('@/lib/jobs/linkOpportunities').SubmittedSite[] | null;
    publishing: PublishingView | null;
}

export const JOB_STATUS_LABEL: Record<JobStatus, string> = {
    designing: 'Designing',
    needs_answers: 'Needs your answers',
    proposed: 'Awaiting approval',
    testing: 'Dry run',
    ready: 'Ready',
    active: 'Active',
    paused: 'Paused',
    done: 'Done',
    rejected: 'Rejected',
    archived: 'Archived',
    failed: 'Failed',
};

const STATUS_TONE: Partial<Record<JobStatus, string>> = {
    needs_answers: 'text-amber-400 border-amber-400/40',
    proposed: 'text-amber-400 border-amber-400/40',
    designing: 'text-sky-400 border-sky-400/40',
    testing: 'text-sky-400 border-sky-400/40',
    ready: 'text-emerald-400 border-emerald-400/40',
    active: 'text-emerald-400 border-emerald-400/40',
    done: 'text-emerald-400 border-emerald-400/40',
    failed: 'text-red-400 border-red-400/40',
};

export function JobStatusBadge({ status, label }: { status: JobStatus; label?: string }) {
    const tone = label === 'Dry run failed' ? 'text-red-400 border-red-400/40' : STATUS_TONE[status] ?? 'text-text-secondary border-border';
    return <span className={`text-[10px] px-1.5 py-0.5 rounded border whitespace-nowrap ${tone}`}>{label ?? JOB_STATUS_LABEL[status]}</span>;
}

/** Whether the card should keep refreshing (something is being worked on). */
export function jobIsBusy(job: JobView): boolean {
    return job.status === 'designing' || job.runs.some((r) => r.status === 'running') || job.opportunities.some(opportunity => ['queued', 'submitting'].includes(opportunity.submission?.state ?? ''));
}

export interface JobListProgress {
    label: string;
    percent: number;
    tone: 'active' | 'waiting' | 'complete' | 'failed' | 'muted';
}

/** Compact, deterministic status for collapsed rows in the Jobs window. */
export function jobListProgress(job: JobView): JobListProgress {
    const running = job.runs.find((run) => run.status === 'running');
    if (running) return { label: running.progressState.label, percent: running.progressState.percent, tone: 'active' };

    const waiting = job.publishing?.ready.filter((d) => d.status === 'ready').length ?? 0;
    if (waiting) return { label: `${waiting} waiting for you`, percent: 100, tone: 'waiting' };

    if (job.design?.skill === 'link_building') {
        const recommended = job.opportunities.filter((opportunity) => linkNeedsAction(opportunity.status) && !opportunity.submission?.movedOn && !['queued', 'submitting'].includes(opportunity.submission?.state ?? '')).length;
        if (recommended) return { label: `${recommended} link recommendation${recommended === 1 ? '' : 's'} ready`, percent: 100, tone: 'waiting' };
    }

    const review = job.runs.find((run) => run.status === 'needs_review' && !(job.design?.skill === 'link_building' && job.opportunities.some(o => o.runId === run.id)));
    if (review) return { label: review.progressState.label || 'Ready for review', percent: 100, tone: 'waiting' };

    const failedSample = job.status === 'proposed' ? job.runs.find((run) => run.dryRun && run.status === 'failed') : undefined;
    if (failedSample) return { label: failedSample.error || 'Dry run failed — retry when ready', percent: 100, tone: 'failed' };

    if (job.status === 'designing') return { label: 'Designing job', percent: 10, tone: 'active' };
    if (job.status === 'needs_answers') return { label: 'Waiting for your answers', percent: 20, tone: 'waiting' };
    if (job.status === 'proposed') return { label: 'Waiting for approval', percent: 25, tone: 'waiting' };
    if (job.status === 'testing') return { label: 'Preparing dry run', percent: 5, tone: 'active' };
    if (job.status === 'ready') return { label: 'Ready to run', percent: 0, tone: 'complete' };
    if (job.status === 'active' && job.design?.schedule.kind === 'hourly') return { label: 'Checks every hour', percent: 0, tone: 'complete' };
    if (job.status === 'active') return { label: job.nextRunAt ? `Next run ${new Date(job.nextRunAt).toLocaleString()}` : 'Waiting for next run', percent: 0, tone: 'complete' };
    if (job.status === 'paused') return { label: 'Paused', percent: 0, tone: 'muted' };
    if (job.status === 'done') return { label: 'Complete', percent: 100, tone: 'complete' };
    if (job.status === 'failed') return { label: job.error || job.runs[0]?.error || 'Failed', percent: 100, tone: 'failed' };
    if (job.status === 'rejected') return { label: 'Rejected', percent: 100, tone: 'muted' };
    return { label: 'Archived', percent: 100, tone: 'muted' };
}

export function scheduleLabel(s: JobDesign['schedule'] | undefined): string {
    if (s?.kind === 'goal') return `Goal: ${s.goal?.quantity ?? 0} per ${s.goal?.period ?? 'week'} · ${s.workWindow?.weekdays.map(d=>['Sun','Mon','Tue','Wed','Thu','Fri','Sat'][d]).join(', ')} ${s.workWindow?.start}–${s.workWindow?.end} (${s.timezone})`;
    if (!s || s.kind === 'once') return 'Once';
    if (s.kind === 'hourly') return 'Every hour';
    if (s.randomWindow) {
        const hour = (h: number) => `${h % 12 || 12} ${h < 12 ? 'AM' : 'PM'}`;
        return `Every ${s.everyDays && s.everyDays % 7 === 0 ? `${s.everyDays / 7} weeks` : `${s.everyDays ?? 1} days`} · ${hour(s.randomWindow.startHour)}–${hour(s.randomWindow.endHour)}, randomized (${s.timezone === 'America/Chicago' ? 'Central' : s.timezone ?? 'UTC'})`;
    }
    const at = s.time ? ` at ${s.time}` : '';
    if (s.kind === 'daily') return `${s.everyDays && s.everyDays > 1 ? `Every ${s.everyDays} days` : 'Every day'}${at}`;
    if (s.kind === 'weekly') return `Every ${(s.weekdays ?? [s.weekday ?? 1]).map(day => ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][day]).join(', ')}${at}`;
    return `Monthly on day ${s.dayOfMonth ?? 1}${at}`;
}

export function workHeading(job: Pick<JobView, 'request' | 'design' | 'workAgreement'>): string {
    if (job.design?.title) return job.design.title;
    const firstLine = (job.workAgreement?.outcome || job.request || '').split(/\r?\n|Carry out this agreed plan:|Definition of done:/i)[0].trim();
    if (!firstLine) return 'Work proposal';
    return firstLine.length <= 80 ? firstLine : firstLine.slice(0, 77).replace(/\s+\S*$/, '') + '…';
}

export function workCadence(job: Pick<JobView, 'design' | 'workAgreement'> & Partial<Pick<JobView, 'publishing'>>): string {
    if (job.publishing?.source.type === 'site' && job.publishing.source.publishedGames) return 'On each game publication';
    const schedule = job.design?.schedule ?? job.workAgreement?.schedule;
    if (schedule) return schedule.kind === 'once' ? 'One-off' : scheduleLabel(schedule);
    return job.workAgreement?.mode === 'once' ? 'One-off' : job.workAgreement?.mode === 'ongoing' ? 'Ongoing' : job.workAgreement?.mode === 'repeating' ? 'Repeating' : 'Timing pending';
}

export function JobLastChecked({ job }: { job: JobView }) {
    if (!job.design || job.design.schedule.kind === 'once') return null;
    if (!job.lastRunAt) return <span> · Not checked yet</span>;
    const date = new Date(job.lastRunAt);
    const label = date.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
    return <span> · Last checked <time dateTime={job.lastRunAt} title={date.toLocaleString()}>{label}</time></span>;
}

export const usd = (micros: number) => `$${(micros / 1_000_000).toFixed(micros < 100_000 ? 3 : 2)}`;

export interface JobFact {
    label: string;
    value: string;
    /** Share of the budget used, 0 to 1, when this fact is spending against a budget. */
    used?: number;
}

/** A job's key details as labelled facts. The company is left out where the card already sits under its company. */
export function jobFacts(job: JobView, options: { showCompany: boolean }): JobFact[] {
    const d = job.design;
    const facts: JobFact[] = [];
    if (options.showCompany) facts.push({ label: 'Company', value: job.companyName });
    if (job.teamRole && options.showCompany) facts.push({ label: 'Owner', value: TEAM[job.teamRole].name });
    if (d) facts.push({ label: 'Schedule', value: workCadence(job) });
    if (d && d.schedule.kind !== 'once') {
        facts.push({ label: 'Last checked', value: job.lastRunAt ? new Date(job.lastRunAt).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : 'Not yet' });
    }
    if (job.completion && d?.skill !== 'social_publish') facts.push({ label: 'Results', value: job.completion === 'automatic' ? 'Automatic' : 'You review' });
    // Publishing jobs spend little and per post; a budget would only be noise.
    if (d?.skill !== 'social_publish') {
        if (manualArtifact(d?.skill)) {
            if (job.spentThisMonthMicros) facts.push({ label: 'Spent', value: usd(job.spentThisMonthMicros) });
        } else if (job.spentThisMonthMicros) {
            facts.push({ label: 'Spent this month', value: usd(job.spentThisMonthMicros) });
        }
    }
    return facts;
}

export function JobFacts({ facts }: { facts: JobFact[] }) {
    if (!facts.length) return null;
    return (
        <dl className="grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-4">
            {facts.map((fact) => (
                <div key={fact.label} className="min-w-0">
                    <dt className="text-[10px] uppercase tracking-wide text-text-secondary">{fact.label}</dt>
                    <dd className="break-words text-xs text-text-primary">{fact.value}</dd>
                    {fact.used !== undefined ? (
                        <dd className="mt-1 h-1 overflow-hidden rounded-full bg-background-elevated" aria-hidden="true">
                            <div className={`h-full rounded-full ${fact.used >= 0.9 ? 'bg-amber-400' : 'bg-primary'}`} style={{ width: `${Math.round(fact.used * 100)}%` }} />
                        </dd>
                    ) : null}
                </div>
            ))}
        </dl>
    );
}

const BUTTON = 'ui-button';
const PRIMARY = 'ui-button-primary';

export { postJobAction as post } from './jobApi';
import { postJobAction as post } from './jobApi';

export function csv(fields: JobField[], runs: JobRunView[]): string {
    const esc = (v: unknown) => `"${String(Array.isArray(v) ? v.join('; ') : v ?? '').replace(/"/g, '""')}"`;
    const rows = runs.flatMap((r) => (r.output?.records ?? []).map((rec) => [...fields.map((f) => esc(rec.values[f.key])), esc(rec.sources.join(' '))].join(',')));
    return [[...fields.map((f) => esc(f.label)), esc('Sources')].join(','), ...rows].join('\n');
}

// ---------- Pieces ----------

export function Questions({ job, onChange }: { job: JobView; onChange: (j: JobView) => void }) {
    const questions = job.design?.questions ?? [];
    const [answers, setAnswers] = useState<Record<string, { option?: string; text?: string }>>(() =>
        Object.fromEntries(questions.map((q) => [q.id, { option: q.recommended }]))
    );
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const submit = async () => {
        setBusy(true);
        setError(null);
        const res = await post(job.id, { action: 'answer', answers });
        setBusy(false);
        if (res.error || !res.job) return setError(res.error ?? 'Failed');
        onChange(res.job);
    };
    return (
        <div className="space-y-3">
            {questions.map((q) => (
                <fieldset key={q.id} className="space-y-1">
                    <legend className="text-sm font-medium">{q.question}</legend>
                    {q.why ? <p className="text-[11px] text-text-secondary">{q.why}</p> : null}
                    {q.options.map((o) => (
                        <label key={o.id} className="flex items-start gap-2 text-xs cursor-pointer">
                            <input
                                type="radio"
                                name={`${job.id}-${q.id}`}
                                checked={answers[q.id]?.option === o.id}
                                onChange={() => setAnswers((a) => ({ ...a, [q.id]: { ...a[q.id], option: o.id } }))}
                                className="mt-0.5"
                            />
                            <span>
                                {o.label}
                                {q.recommended === o.id ? <span className="ml-1 text-[10px] text-emerald-400">recommended</span> : null}
                                {o.detail ? <span className="block text-[11px] text-text-secondary">{o.detail}</span> : null}
                            </span>
                        </label>
                    ))}
                    <input
                        value={answers[q.id]?.text ?? ''}
                        onChange={(e) => setAnswers((a) => ({ ...a, [q.id]: { ...a[q.id], text: e.target.value } }))}
                        placeholder={q.options.length ? 'Anything to add (optional)' : 'Your answer'}
                        className="h-7 w-full px-2 rounded border border-border bg-background-elevated text-xs"
                        aria-label={`Answer: ${q.question}`}
                    />
                </fieldset>
            ))}
            {error ? <p role="alert" className="text-xs text-red-400">{error}</p> : null}
            <button type="button" className={PRIMARY} disabled={busy} onClick={() => void submit()}>
                {busy ? 'Sending…' : 'Answer and finish the design'}
            </button>
        </div>
    );
}

/** The first sentences of a brief: enough to know what a run does without reading all of it. */
export function briefLead(instructions: string, max = 320): string {
    const clean = instructions.replace(/\s+/g, ' ').trim();
    if (clean.length <= max) return clean;
    const cut = clean.slice(0, max);
    const stop = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('? '), cut.lastIndexOf('! '));
    return stop > max * 0.4 ? cut.slice(0, stop + 1) : `${cut.slice(0, cut.lastIndexOf(' '))}…`;
}

/** The plan as a person reads it: what will happen and what you get, then the reasoning and rules one click away. */
export function DesignSummary({ job }: { job: JobView }) {
    const d = job.design;
    if (!d) return null;
    const required = d.fields.filter((f) => f.required);
    const optional = d.fields.filter((f) => !f.required);
    const lead = briefLead(d.instructions);
    const tile = 'rounded-lg border border-border p-2.5';
    return (
        <div className="space-y-3 text-sm">
            <div>
                <p className="text-[11px] uppercase tracking-wider text-text-secondary">The plan</p>
                <p className="mt-1 leading-6">{lead}</p>
            </div>
            <dl className="grid gap-2 sm:grid-cols-3">
                <div className={tile}><dt className="text-[11px] uppercase tracking-wider text-text-secondary">How often</dt><dd className="mt-0.5">{workCadence(job)}<span className="block text-xs text-text-secondary">{job.publishing?.source.type === 'site' && job.publishing.source.publishedGames ? 'Three platform drafts per game' : d.recordsPerRun + (d.recordsPerRun === 1 ? ' result' : ' results') + ' each time'}</span></dd></div>
                <div className={tile}><dt className="text-[11px] uppercase tracking-wider text-text-secondary">Where results go</dt><dd className="mt-0.5">{job.deliveryLabel}</dd></div>
                <div className={tile}><dt className="text-[11px] uppercase tracking-wider text-text-secondary">Kind of work</dt><dd className="mt-0.5 capitalize">{d.category}</dd></div>
            </dl>
            <div>
                <p className="text-[11px] uppercase tracking-wider text-text-secondary">What you get each time</p>
                <ul className="mt-1.5 flex flex-wrap gap-1.5">
                    {required.map((f) => <li key={f.key} className="rounded-full border border-primary/40 bg-primary/10 px-2.5 py-1 text-xs" title={f.description}>{f.label}</li>)}
                    {optional.map((f) => <li key={f.key} className="rounded-full border border-border px-2.5 py-1 text-xs text-text-secondary" title={f.description}>{f.label} <span className="opacity-70">when available</span></li>)}
                </ul>
            </div>
            {d.delivery.setupSteps.length ? (
                <div className={`rounded-lg border p-2.5 ${job.deliveryRunnable ? 'border-border' : 'border-amber-400/40'}`}>
                    <p className="font-medium">One-time setup{job.deliveryRunnable ? '' : ' (needed before real runs)'}</p>
                    <ol className="mt-1 list-decimal space-y-0.5 pl-5 text-xs">{d.delivery.setupSteps.map((step, i) => <li key={i}>{step}</li>)}</ol>
                </div>
            ) : null}
            <div className="divide-y divide-border rounded-lg border border-border text-sm">
                {d.findings.length ? <details className="p-2.5"><summary className="cursor-pointer">Why this plan <span className="text-text-secondary">· {d.findings.length} thing{d.findings.length === 1 ? '' : 's'} the team found first</span></summary><ul className="mt-2 list-disc space-y-1 pl-5 text-text-secondary">{d.findings.map((finding, i) => <li key={i}>{finding}</li>)}</ul></details> : null}
                {d.safeguards.length ? <details className="p-2.5"><summary className="cursor-pointer">Rules it will not break <span className="text-text-secondary">· {d.safeguards.length}</span></summary><ul className="mt-2 list-disc space-y-1 pl-5 text-text-secondary">{d.safeguards.map((rule, i) => <li key={i}>{rule}</li>)}</ul></details> : null}
                <details className="p-2.5"><summary className="cursor-pointer">Where it gets its information</summary><p className="mt-2 text-text-secondary">{d.sourcePolicy}</p></details>
                {d.delivery.detail ? <details className="p-2.5"><summary className="cursor-pointer">Exactly what is saved, and where</summary><p className="mt-2 text-text-secondary">{d.delivery.detail}</p></details> : null}
                {d.fields.some((f) => f.description) ? <details className="p-2.5"><summary className="cursor-pointer">What each part of a result means</summary><dl className="mt-2 space-y-1.5 text-text-secondary">{d.fields.filter((f) => f.description).map((f) => <div key={f.key}><dt className="inline font-medium text-text-primary">{f.label}: </dt><dd className="inline">{f.description}</dd></div>)}</dl></details> : null}
                <details className="p-2.5"><summary className="cursor-pointer">The full brief each run follows</summary><p className="mt-2 whitespace-pre-wrap text-text-secondary">{d.instructions}</p></details>
            </div>
        </div>
    );
}

export function Approve({ job, onChange, recovery = false }: { job: JobView; onChange: (j: JobView) => void; recovery?: boolean }) {
    const manual = manualArtifact(job.design?.skill);
    const [completion, setCompletion] = useState<'review' | 'automatic'>((recovery ? job.completion : job.design?.recommendedCompletion) ?? 'review');
    const [busy, setBusy] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);
    const retrying = job.runs.some((run) => run.dryRun && run.status === 'failed');
    const undo = useUndo();
    const act = async (body: Record<string, unknown>, label: string) => {
        setBusy(label);
        setError(null);
        const res = await post(job.id, body);
        setBusy(null);
        if (res.error || !res.job) return setError(res.error ?? 'Failed');
        onChange(res.job);
        // Invalidate any jobs-list request that started before this approval. Without this,
        // its older proposed state can replace the freshly returned testing/running state.
        window.dispatchEvent(new Event('nucleas:jobs-changed'));
    };
    if (undo.pending) return undo.bar;
    return (
        <div className="space-y-2 rounded border border-border p-2">
            {!recovery && <p className="text-xs font-medium">{manual ? 'One-time generation' : 'When a run finishes'}</p>}
            {!recovery && (manual ? <p className="text-xs text-text-secondary">Runs only when you request it. Review the draft before accepting it. Generate an update later to compare versions; it will never repeat automatically.</p> : (['review', 'automatic'] as const).map((c) => (
                <label key={c} className="flex items-start gap-2 text-xs cursor-pointer">
                    <input type="radio" name={`${job.id}-completion`} checked={completion === c} onChange={() => setCompletion(c)} className="mt-0.5" />
                    <span>
                        {c === 'review' ? 'I review each result before it counts' : 'Complete automatically when every check passes'}
                        {job.design?.recommendedCompletion === c ? <span className="ml-1 text-[10px] text-emerald-400">recommended</span> : null}
                        <span className="block text-[11px] text-text-secondary">
                            {c === 'review' ? 'Every run waits for you.' : 'Runs that fail any check (missing fields, no sources, reviewer concerns) still wait for you.'}
                        </span>
                    </span>
                </label>
            )))}
            {!recovery && <p className="text-xs text-text-secondary">Spending is limited only by your organization&rsquo;s monthly budget, set in AI budgets. The cost is shown with each result.</p>}
            {error ? <p role="alert" className="text-xs text-red-400">{error}</p> : null}
            <div className="flex gap-2">
                <button type="button" className={PRIMARY} disabled={busy !== null} onClick={() => void act({ action: 'approve', completion: manual ? 'review' : completion }, 'approve')}>
                    {busy === 'approve' ? 'Starting…' : manual ? retrying ? 'Retry generation' : 'Generate draft' : retrying ? 'Retry dry run' : 'Approve and run a dry run'}
                </button>
                <button
                    type="button"
                    className={BUTTON}
                    disabled={busy !== null}
                    onClick={() => undo.start('Plan rejected. Nothing will run.', () => void act({ action: 'reject' }, 'reject'))}
                >
                    Reject
                </button>
            </div>
            {!recovery && <p className="text-[11px] text-text-secondary">{manual ? 'Generate once, review, then save the new version. Nothing is scheduled.' : 'A dry run does the work once without delivering anything, so you can check a sample first.'}</p>}
        </div>
    );
}

function ResultValue({ field, value }: { field: JobField; value: unknown }) {
    if (field.key === 'brand_profile') return <BrandVoiceResult value={value} />;
    if (field.key === 'priority_pages') {
        let parsed = value;
        if (typeof parsed === 'string') {
            try { parsed = JSON.parse(parsed); } catch { /* show the original text below */ }
        }
        if (Array.isArray(parsed)) {
            const pages = parsed.filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object');
            if (pages.length) return (
                <div className="space-y-3">
                    {pages.map((page, index) => {
                        const url = String(page.url ?? '');
                        const keywords = Array.isArray(page.keywords) ? page.keywords.map(String) : String(page.keywords ?? '').split(',').map((item) => item.trim()).filter(Boolean);
                        return (
                            <section key={`${url}-${index}`} className="rounded-lg border border-border bg-background-elevated/50 p-3">
                                {url ? <a href={url} target="_blank" rel="noreferrer" className="font-medium text-primary underline break-all">{url}</a> : <p className="font-medium">Priority page {index + 1}</p>}
                                {page.purpose ? <p className="mt-1 leading-6 text-text-primary">{String(page.purpose)}</p> : null}
                                {keywords.length ? <div className="mt-2 flex flex-wrap gap-1.5">{keywords.map((keyword) => <span key={keyword} className="rounded-full border border-border px-2 py-0.5 text-xs text-text-secondary">{keyword}</span>)}</div> : null}
                            </section>
                        );
                    })}
                </div>
            );
        }
    }
    if (Array.isArray(value)) {
        if (!value.length) return <span>—</span>;
        return <ul className="space-y-1">{value.map((item, index) => <li key={index} className="flex gap-2"><span className="text-text-secondary">•</span><span>{typeof item === 'object' ? JSON.stringify(item) : String(item)}</span></li>)}</ul>;
    }
    if (value && typeof value === 'object') return <pre className="overflow-x-auto whitespace-pre-wrap rounded bg-background-elevated p-2 text-xs">{JSON.stringify(value, null, 2)}</pre>;
    const text = value === undefined || value === null ? '' : String(value);
    if (field.type === 'url' && text) return <a href={text} target="_blank" rel="noreferrer" className="text-primary underline break-all">{text}</a>;
    if (field.type === 'long_text' && text) return <IdeChatMarkdown text={text} />;
    return <span className="whitespace-pre-wrap break-words leading-relaxed">{text || '—'}</span>;
}

function RedditPostPanel({ values, subreddit }: { values: Record<string, unknown>; subreddit?: string | null }) {
    const post = redditPostFromRecord(values);
    const [copied, setCopied] = useState<string | null>(null);
    if (!post) return null;
    const copy = async (label: string, value: string) => {
        try {
            await navigator.clipboard.writeText(value);
            setCopied(label);
            window.setTimeout(() => setCopied((current) => (current === label ? null : current)), 1500);
        } catch {
            setCopied('failed');
        }
    };
    const button = 'rounded border border-border px-2.5 py-1 text-xs hover:bg-background-card';
    return (
        <section className="border-b border-border bg-background-elevated/30 px-4 py-3" aria-label="Post to Reddit">
            <div className="flex flex-wrap items-center gap-2">
                <p className="mr-auto text-xs text-text-secondary">
                    {subreddit ? <>Post by hand to <a href={subredditSubmitUrl(subreddit)} target="_blank" rel="noreferrer" className="text-primary underline">r/{subreddit}</a></> : 'No subreddit is set for this company. Add it in the Company window, then post by hand.'}
                </p>
                <button type="button" className={button} onClick={() => copy('title', post.title)}>{copied === 'title' ? 'Copied' : 'Copy title'}</button>
                <button type="button" className={button} onClick={() => copy('body', post.body)} disabled={!post.body}>{copied === 'body' ? 'Copied' : 'Copy body'}</button>
                <button type="button" className="rounded bg-primary px-2.5 py-1 text-xs text-[var(--nucleas-ink)]" onClick={() => copy('both', post.combined)}>{copied === 'both' ? 'Copied' : 'Copy for Reddit'}</button>
                {subreddit ? <a href={subredditSubmitUrl(subreddit)} target="_blank" rel="noreferrer" className={button}>Open submit page</a> : null}
            </div>
            {copied === 'failed' ? <p className="mt-1 text-[11px] text-red-400">Could not copy. Select the text and copy it by hand.</p> : null}
        </section>
    );
}

export function ModelPath({ run }: { run: Pick<JobRunView, 'modelPath' | 'costMicros'> }) {
    const steps = run.modelPath ?? [];
    if (!steps.length) return <p className="text-xs text-text-secondary">No model calls were recorded for this run.</p>;
    const { unknownModels } = costSummary(steps);
    return (
        <section className="rounded-lg border border-border bg-background-elevated/40 p-4" aria-label="Models used">
            <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-text-secondary">Models used</h3>
            <p className="mb-4 text-xs text-text-secondary">{steps.length} model {steps.length === 1 ? 'call' : 'calls'} · {usd(run.costMicros)} recorded{unknownModels.length ? ' + unknown charges' : ''}</p>
            <ol className="space-y-2">
                {steps.map((step, i) => (
                    <li key={i} className="relative ml-2 space-y-1 border-l-2 border-primary/30 pb-3 pl-4 text-sm leading-6">
                        <span aria-hidden="true" className="absolute -left-[5px] top-2 h-2 w-2 rounded-full bg-primary" />
                        <span className="mr-2 text-xs tabular-nums text-text-secondary">{i + 1}</span>
                        <span className="font-medium">{step.stage === 'plan' ? 'Plan' : step.stage === 'work' ? 'Work' : 'Review'}</span>
                        <span className="text-text-secondary"> · {step.note} · </span>
                        <span className="font-mono text-xs">{step.model}</span>
                        <span className={`ml-2 rounded border px-1.5 py-0.5 text-[10px] ${step.free ? 'border-border text-text-secondary' : 'border-primary/40 text-primary'}`}>{step.free ? 'Free' : 'Paid'}</span>
                        <span className="ml-2 text-xs text-text-secondary">{step.costMicros === null ? (step.free ? '' : 'cost unknown') : usd(step.costMicros)}</span>
                        <p className="text-xs text-text-secondary">{step.member ? `${step.member} · ` : ''}{step.reason}</p>
                        {step.assignment && <p className="whitespace-pre-line break-words text-xs"><strong>Assignment</strong> · {step.assignment}</p>}
                        {step.tools?.length ? <p className="text-xs"><strong>Tools used</strong> · {step.tools.join(', ')}</p> : null}
                        {step.outcome && <p className="whitespace-pre-line break-words text-xs"><strong>{step.stage === 'plan' ? 'Instructions sent to worker' : 'Result'}</strong> · {step.outcome}</p>}
                        {step.error ? <p className="text-xs text-amber-300">Failed: {step.error}</p> : null}
                    </li>
                ))}
            </ol>
            {unknownModels.length ? <p className="mt-2 text-xs text-amber-300">Cost could not be confirmed for {unknownModels.join(', ')}. This can happen after a provider error or when usage or pricing is unavailable; any unconfirmed charges are not included below.</p> : null}
        </section>
    );
}

export function Results({ job, run, view = 'all', onChange, hideFix = false }: { job: JobView; run: JobRunView; view?: 'all' | 'content' | 'evidence'; onChange?: (job: JobView) => void; hideFix?: boolean }) {
    const fields = job.design?.fields ?? [];
    const records = run.output?.records ?? [];
    return (
        <div className="space-y-5 text-sm">
            {view !== 'content' && <ContentQualityDetails quality={run.quality} />}
            {run.error && <p className="text-sm text-amber-300">{run.error}</p>}
            {view !== 'content' && !hideFix && needsErrorHelp(run, job.design?.skill) && <div className="flex flex-wrap items-center gap-2"><TalkItThrough jobId={job.id} runId={run.id} name={ownerOf(job)} />{onChange && <DismissAttention job={job} onChange={onChange} />}</div>}
            {run.output?.summary ? <section className="rounded-lg border border-border bg-background-elevated/40 p-4"><h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-text-secondary">Summary</h3><p className="whitespace-pre-wrap leading-6">{run.output.summary}</p></section> : null}
            {view !== 'evidence' && records.map((r, i) => (
                <article key={i} className="overflow-hidden rounded-lg border border-border">
                    <header className="border-b border-border bg-background-elevated px-4 py-3"><h3 className="text-base font-semibold">{job.design?.skill === 'brand_voice' ? 'Brand voice' : job.design?.skill === 'marketing_plan' ? 'Marketing plan' : job.design?.skill === 'link_building' ? `Link opportunity${records.length > 1 ? ` ${i + 1}` : ''}` : records.length === 1 ? run.status === 'completed' ? 'Result' : 'Draft result' : `Result ${i + 1}`}</h3></header>
                    {job.design?.skill === 'social_media' ? <RedditPostPanel values={r.values} subreddit={job.companySubreddit} /> : null}
                    {job.design?.skill === 'signature_outreach' && typeof r.values.screenshot === 'string' && /^https:\/\/[\w.-]+\.public\.blob\.vercel-storage\.com\//.test(r.values.screenshot) ? <a href={r.values.screenshot} target="_blank" rel="noreferrer"><img src={r.values.screenshot} alt={`Tailnote signature concept for ${r.values.company}`} className="mx-auto max-h-96 max-w-full" /></a> : null}
                    <dl className="divide-y divide-border">
                        {fields.map((f) => {
                                        const v = r.values[f.key];
                                        const problem = run.issues.find((x) => x.record === i && x.field === f.key);
                                        return (
                                            <div key={f.key} className={`grid gap-2 px-4 py-4 ${f.type === 'long_text' ? '' : 'sm:grid-cols-[180px_minmax(0,1fr)] sm:gap-5'} ${problem ? 'bg-amber-400/5' : ''}`} title={problem?.problem}>
                                                <dt className="text-xs font-semibold uppercase tracking-wide text-text-secondary">{f.label}</dt>
                                                <dd className={`min-w-0 text-sm leading-6 ${problem ? 'text-amber-300' : 'text-text-primary'}`}>
                                                <ResultValue field={f} value={v} />
                                                {problem ? <span className="mt-1 block text-xs">Check: {problem.problem}</span> : null}
                                                </dd>
                                            </div>
                                        );
                        })}
                        <div className="grid gap-2 bg-background-elevated/30 px-4 py-3 sm:grid-cols-[180px_minmax(0,1fr)] sm:gap-5"><dt className="text-xs font-semibold uppercase tracking-wide text-text-secondary">Sources</dt><dd><details open={view !== 'content'}><summary className="cursor-pointer text-primary">{r.sources.length} source links</summary><ul className="mt-2 space-y-1.5">{r.sources.map((s, j) => <li key={j}><a href={s} target="_blank" rel="noreferrer" className="text-sm text-primary underline break-all">{s}</a></li>)}</ul></details></dd></div>
                    </dl>
                </article>
            ))}
            {run.issues.length ? (
                <div className="rounded-lg border border-amber-400/40 bg-amber-400/5 p-4 text-amber-300">
                    <p className="font-medium">Checks that did not pass</p>
                    <ul className="list-disc pl-4">
                        {run.issues.slice(0, 10).map((x, i) => (
                            <li key={i}>
                                {x.record >= 0 ? `Record ${x.record + 1}: ` : ''}
                                {x.problem}
                            </li>
                        ))}
                    </ul>
                </div>
            ) : null}
            {run.review && (view !== 'content' || run.review.verdict === 'fail') ? (
                <section className={`rounded-lg border p-4 ${run.review.verdict === 'pass' ? 'border-emerald-400/40 bg-emerald-400/5 text-emerald-300' : 'border-amber-400/40 bg-amber-400/5 text-amber-300'}`}><h3 className="mb-2 text-xs font-semibold uppercase tracking-wider">Reviewer · {run.review.model.split('/').pop()}</h3><p className="leading-6">{run.review.notes}</p></section>
            ) : null}
            {run.output?.gaps.length ? <p className="text-text-secondary">Could not find: {run.output.gaps.join('; ')}</p> : null}
            {view !== 'content' && run.researchProgress && <section className="rounded-lg border border-border p-4"><h3 className="mb-2 text-xs font-semibold uppercase text-text-secondary">Research dataset</h3>
                <p>{run.researchProgress.discovered ?? 0} new leads saved · {run.researchProgress.opened ?? 0} readable sites checked · {run.researchProgress.recalled ?? 0} saved leads supplied · {run.researchProgress.verified ?? 0} facts confirmed · {run.researchProgress.needsCheck ?? 0} need one more check</p>
                {run.researchProgress.searchDown ? <p className="mt-1 text-amber-400">Web search returned nothing when this run started, so its results may be thin. This points to a search problem, not a lack of companies.</p> : null}
            </section>}
            {view !== 'content' && <ModelPath run={run} />}
            {view === 'evidence' && records.map((r, i) => <section key={i}><h3 className="font-medium">Sources · result {i + 1}</h3><ul className="mt-2 space-y-2">{r.sources.map(url => <li key={url}><a className="break-all text-primary underline" href={url} target="_blank" rel="noreferrer">{url}</a></li>)}</ul></section>)}

        </div>
    );
}

export function RunBlock({ job, run, onChange, onView, inlineResult = false }: { job: JobView; run: JobRunView; onChange: (j: JobView) => void; onView: (run: JobRunView) => void; inlineResult?: boolean }) {
    const failure = failedRunSummary(run);
    const [busy, setBusy] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);
    const decide = async (action: 'accept_run' | 'reject_run') => {
        setBusy(action);
        setError(null);
        const note = action === 'reject_run' ? await askText('What should change? Optional feedback for the next attempt.') : undefined;
        if (note === null) { setBusy(null); return; }
        const res = await post(job.id, { action, runId: run.id, note, revision: run.editorRevision ?? 0 }).catch(() => ({ error: 'Could not save the decision. Try again.', job: undefined }));
        setBusy(null);
        // Tell every other open window (Marketing, Content, Voice, Jobs) so none keeps showing this run as waiting.
        // A failed decision usually means the run was already decided somewhere else, so refresh then too.
        window.dispatchEvent(new Event('nucleas:jobs-changed'));
        if (res.error || !res.job) return setError(res.error ?? 'Failed');
        onChange(res.job);
        if (action === 'accept_run' && job.design?.skill === 'brand_voice') window.dispatchEvent(new Event('nucleas:voice-generated'));
    };
    const plain = usePlainReason(job.id, run);
    const who = ownerOf(job), first = job.ownerName ? who.split(' ')[0] : 'The team';
    const problem = Boolean(error) || needsErrorHelp(run, job.design?.skill);
    const pill = run.status === 'running' ? { label: 'Working', tone: 'border-sky-400/40 text-sky-300' }
        : run.status === 'needs_review' ? { label: 'Needs you', tone: 'border-amber-400/40 text-amber-300' }
        : run.status === 'failed' ? { label: 'Stopped', tone: 'border-red-400/40 text-red-300' }
        : run.status === 'rejected' ? { label: 'Declined', tone: 'border-border text-text-secondary' }
        : problem ? { label: 'Needs a check', tone: 'border-amber-400/40 text-amber-300' }
        : { label: 'Done', tone: 'border-emerald-400/40 text-emerald-300' };
    // The header above already says where the job stands; a finished latest run with nothing to do adds no box.
    const latest = run.id === job.runs[0]?.id;
    if (latest && inlineResult && run.status === 'completed' && !problem && !run.adminDraftLinks?.length && job.design?.skill !== 'casino_discovery') return null;
    const when = new Date(run.startedAt).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
    return (
        <section aria-label="Next step" className="space-y-3 rounded-lg border border-border bg-background-elevated/40 p-3 sm:p-4">
            <div className="flex flex-wrap items-center gap-2">
                {(!latest || !['Working', 'Needs you'].includes(pill.label)) && <span className={`rounded-full border px-2 py-0.5 text-xs ${pill.tone}`}>{pill.label}</span>}
                <span className="text-xs text-text-secondary">{run.dryRun ? 'Trial run' : job.design?.schedule.kind === 'once' ? 'Started' : 'Run'} {when}</span>
            </div>
            {run.status === 'running' ? (
                <div role="status" aria-live="polite">
                    <p className="text-sm">Now: {run.progressState.label}</p>
                    <div className="mt-2 h-2 overflow-hidden rounded-full bg-background-elevated" aria-label={`Progress: ${run.progressState.percent}%`}>
                        <div className="h-full rounded-full bg-primary transition-[width] duration-700 ease-out" style={{ width: `${run.progressState.percent}%` }} />
                    </div>
                    {run.progress.length > 1 ? <details className="mt-2 text-xs text-text-secondary"><summary className="cursor-pointer">What {first === 'The team' ? 'the team' : first} has done so far</summary><ul className="mt-1 space-y-0.5 text-[11px]">{run.progress.slice(-8).map((p, i, list) => <li key={`${p}-${i}`} className={i === list.length - 1 ? 'text-text-primary' : ''}>{i === list.length - 1 ? '● ' : '✓ '}{p}</li>)}</ul>{run.attempt > 1 ? <p className="mt-1">Recovery attempt {run.attempt}</p> : null}</details> : null}
                </div>
            ) : null}
            {failure ? <div className="space-y-1 text-sm break-words">
                {plain.text ? <>
                    <p className="whitespace-pre-wrap">{plain.text}</p>
                    <details className="text-xs text-text-secondary"><summary className="cursor-pointer">What the system recorded</summary><p className="mt-1 whitespace-pre-wrap">{failure.reason}</p></details>
                </> : <>
                    <p className="whitespace-pre-wrap">{failure.reason}</p>
                    {plain.loading && <p role="status" className="text-xs text-text-secondary">Putting this in plain English…</p>}
                </>}
                {failure.tried && <p className="text-xs text-text-secondary">What {first === 'The team' ? 'the team' : first} tried: {failure.tried.charAt(0).toLowerCase() + failure.tried.slice(1)}</p>}
            </div> : run.error && run.status !== 'running' ? <p className="text-sm">{run.error}</p> : null}
            {run.status === 'needs_review' && job.canManage ? (
                <div className="space-y-2">
                    <p className="text-sm">{resultDecision(job, run.dryRun).detail}</p>
                    <div className="flex flex-wrap gap-2">
                    <button type="button" className={PRIMARY} disabled={busy !== null} onClick={() => void decide('accept_run')}>
                        {busy === 'accept_run' ? 'Saving…' : resultDecision(job, run.dryRun).label}
                    </button>
                    <button type="button" className={BUTTON} disabled={busy !== null} onClick={() => void decide('reject_run')}>
                        Decline
                    </button>
                    </div>
                </div>
            ) : run.status === 'completed' && !problem ? <p className="text-sm text-text-secondary">Nothing for you to do.{job.status === 'active' && job.nextRunAt ? ` Next run ${new Date(job.nextRunAt).toLocaleString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' })}.` : ''}</p> : null}
            {run.adminDraftLinks?.map((link, i) => <a key={link} className="block text-xs text-primary underline" href={link} target="_blank" rel="noreferrer">Open casino draft {i + 1} in Frugal Gambler admin</a>)}
            {job.design?.skill === 'casino_discovery' && !run.adminDraftLinks?.length && run.status === 'completed' && Boolean(run.output?.records.length) && job.canManage ? (
                <button type="button" className={PRIMARY} disabled={busy !== null} onClick={() => void decide('accept_run')}>Add accepted results to Frugal Gambler admin as drafts</button>
            ) : null}
            {run.output && !inlineResult ? (
                <div className="flex items-center justify-between gap-3 rounded border border-border bg-background p-2">
                    <p className="min-w-0 text-xs line-clamp-2">{run.output.summary || `${run.output.records.length} result${run.output.records.length === 1 ? '' : 's'}`}</p>
                    <button type="button" className={BUTTON} onClick={() => onView(run)}>See the result</button>
                </div>
            ) : null}
            {problem && run.status !== 'running' ? <div className="flex flex-wrap items-center gap-3"><TalkItThrough jobId={job.id} runId={run.id} error={error ?? undefined} name={who} canRetry={job.canManage && ['ready', 'active'].includes(job.status) && !jobIsBusy(job)} onChange={onChange} /><DismissAttention job={job} onChange={onChange} /></div> : null}
            {run.status === 'failed' && (!run.output || inlineResult) ? (
                <button type="button" className="text-xs text-text-secondary underline underline-offset-2" onClick={() => onView(run)}>Details of this run</button>
            ) : null}
            {error ? <p role="alert" className="text-xs text-red-400">{error}</p> : null}
        </section>
    );
}

/** A stopped run's reason in plain English: saved on the run, or written once the first time someone sees it. */
function usePlainReason(jobId: string, run: JobRunView) {
    const [fetched, setFetched] = useState<{ runId: string; text: string | null } | null>(null);
    const want = run.status === 'failed' && !run.plainReason;
    useEffect(() => {
        if (!want) return;
        const controller = new AbortController();
        void fetch(`/api/os/jobs/${jobId}/explain`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ runId: run.id }), signal: controller.signal })
            .then(r => r.ok ? r.json() : { text: null }).then((b: { text?: string | null }) => setFetched({ runId: run.id, text: b.text ?? null }))
            .catch(() => { if (!controller.signal.aborted) setFetched({ runId: run.id, text: null }); });
        return () => controller.abort();
    }, [jobId, run.id, want]);
    const text = run.plainReason ?? (fetched?.runId === run.id ? fetched.text : null);
    return { text, loading: want && fetched?.runId !== run.id };
}

/** The teammate who owns the work, by the name people see. */
export function ownerOf(job: JobView): string {
    return job.ownerName ?? memberName(memberOf(job));
}

export { default as OpportunityTracker } from './OpportunityTracker';

type SeoBriefView = { projectId: string; projectName: string; status: 'draft' | 'approved'; summary: string; audience: string; goals: string[]; primaryTopics: string[]; competitors: string[]; excludedTopics: string[]; geographicTargets: string[]; positioning: string; priorityPages: { url: string; purpose: string; keywords: string[] }[]; notes: string; revision: number; approvedAt: string | null };

export function SeoBriefEditor({ job }: { job: JobView }) {
    const [brief, setBrief] = useState<SeoBriefView | null>(null);
    const [editing, setEditing] = useState(false);
    const [form, setForm] = useState<Record<string, string>>({});
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    useEffect(() => {
        if (!job.projectId) return;
        let cancelled = false;
        void fetch(`/api/os/seo-briefs/${job.projectId}?companyId=${job.companyId}`, { cache: 'no-store' }).then(async (res) => {
            const body = (await res.json().catch(() => ({}))) as { brief?: SeoBriefView | null };
            if (!cancelled) setBrief(body.brief ?? null);
        });
        return () => { cancelled = true; };
    }, [job.companyId, job.projectId, job.updatedAt]);
    const open = () => {
        if (!brief) return;
        setForm({ summary: brief.summary, audience: brief.audience, goals: brief.goals.join('\n'), primaryTopics: brief.primaryTopics.join('\n'), competitors: brief.competitors.join('\n'), excludedTopics: brief.excludedTopics.join('\n'), geographicTargets: brief.geographicTargets.join('\n'), positioning: brief.positioning, priorityPages: JSON.stringify(brief.priorityPages, null, 2), notes: brief.notes });
        setEditing(true);
    };
    const save = async (status: 'draft' | 'approved') => {
        if (!job.projectId) return;
        setBusy(true); setError(null);
        const list = (key: string) => (form[key] ?? '').split('\n').map((v) => v.trim()).filter(Boolean);
        let priorityPages: unknown = [];
        try { priorityPages = JSON.parse(form.priorityPages || '[]'); } catch { setBusy(false); setError('Priority pages must be valid JSON.'); return; }
        const res = await fetch(`/api/os/seo-briefs/${job.projectId}`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ companyId: job.companyId, status, summary: form.summary, audience: form.audience, goals: list('goals'), primaryTopics: list('primaryTopics'), competitors: list('competitors'), excludedTopics: list('excludedTopics'), geographicTargets: list('geographicTargets'), positioning: form.positioning, priorityPages, notes: form.notes }) });
        const body = (await res.json().catch(() => ({}))) as { brief?: SeoBriefView; error?: string };
        setBusy(false);
        if (!res.ok || !body.brief) return setError(body.error ?? 'Could not save the brief.');
        setBrief(body.brief); setEditing(false);
    };
    if (!brief) return <p className="text-xs text-text-secondary">Accept the generated result to create the editable SEO brief.</p>;
    const textarea = (key: string, label: string, rows = 3) => <label className="block space-y-1"><span className="text-xs font-medium">{label}</span><textarea value={form[key] ?? ''} onChange={(e) => setForm((v) => ({ ...v, [key]: e.target.value }))} rows={rows} className="w-full rounded border border-border bg-background-elevated px-2 py-1.5 text-sm" /></label>;
    return <>
        <div className="rounded border border-border p-2 flex items-center gap-2"><div className="min-w-0 flex-1"><p className="text-xs font-medium">SEO brief · {brief.projectName}</p><p className="text-[11px] text-text-secondary">{brief.status === 'approved' ? `Approved · revision ${brief.revision}` : `Draft · revision ${brief.revision}`}</p></div><button type="button" className={PRIMARY} onClick={open}>{brief.status === 'approved' ? 'View or edit brief' : 'Edit and approve'}</button></div>
            <Modal isOpen={editing} onClose={() => setEditing(false)} title={`SEO brief · ${brief.projectName}`} maxWidth="4xl" appearance="theme">
            <div className="space-y-4">
                <p className="text-xs text-text-secondary">Edits return the brief to draft unless you approve it. Approved content becomes hard context for this project’s SEO marketing work.</p>
                {textarea('summary', 'Property and offering', 4)}{textarea('audience', 'Target audience', 4)}
                <div className="grid sm:grid-cols-2 gap-4">{textarea('goals', 'SEO goals (one per line)')}{textarea('primaryTopics', 'Primary topics (one per line)')}{textarea('competitors', 'Search competitors (one per line)')}{textarea('excludedTopics', 'Excluded topics and audiences (one per line)')}{textarea('geographicTargets', 'Geographic targets (one per line)')}{textarea('positioning', 'Search positioning')}</div>
                {textarea('priorityPages', 'Priority pages (JSON: url, purpose, keywords[])', 8)}{textarea('notes', 'Strategy notes', 3)}
                {error ? <p role="alert" className="text-xs text-red-400">{error}</p> : null}
                <div className="flex gap-2"><button type="button" className={BUTTON} disabled={busy} onClick={() => void save('draft')}>Save draft</button><button type="button" className={PRIMARY} disabled={busy} onClick={() => void save('approved')}>{busy ? 'Saving…' : 'Approve brief'}</button></div>
            </div>
        </Modal>
    </>;
}
