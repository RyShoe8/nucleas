'use client';

import { useEffect, useMemo, useState } from 'react';
import { workState } from '@/lib/work/presentation';
import type { ActivityItem } from '@/lib/activity/types-client';
import { TEAM, TEAM_ROLES, type TeamRole } from '@/lib/companies/teamRoles';
import { useWindowManager } from '@/hooks/os/useWindowManager';
import { jobIsBusy, scheduleLabel, type JobView } from './JobPrimitives';
import { jobLine, memberName, memberOf, modeLine, queueFor, type QueueItem } from './workQueue';

/**
 * The Work window: what needs you first, as one list across every job, then each company's team members
 * and the jobs they own. A job opens to three tabs: what is waiting (one at a time), its settings (each
 * saved as you change it), and how it went (history, then the deeper detail one click further).
 */

const MEMBER_TONE: Partial<Record<TeamRole, string>> = {
    marketing: 'bg-sky-500/15 text-sky-300',
    content: 'bg-amber-500/15 text-amber-200',
    engineering: 'bg-emerald-500/15 text-emerald-300',
    design: 'bg-primary/15 text-primary',
    creative: 'bg-amber-500/15 text-amber-300',
    support: 'bg-rose-500/15 text-rose-300',
    operations: 'bg-slate-500/20 text-slate-300',
};

function Member({ role }: { role: TeamRole | null }) {
    const label = role ? memberName(role) : 'Nucleas';
    return <span aria-hidden="true" title={label} className={`inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[10px] font-semibold ${role ? MEMBER_TONE[role] ?? 'bg-background-elevated' : 'bg-background-elevated text-text-secondary'}`}>{label.slice(0, 2)}</span>;
}

function Pill({ tone, children }: { tone: 'wait' | 'on' | 'off' | 'busy' | 'bad'; children: React.ReactNode }) {
    const cls = { wait: 'border-amber-400/40 text-amber-300', on: 'border-emerald-400/40 text-emerald-300', off: 'border-border text-text-secondary', busy: 'border-sky-400/40 text-sky-300', bad: 'border-red-400/40 text-red-300' }[tone];
    return <span className={`shrink-0 whitespace-nowrap rounded-full border px-2 py-0.5 text-[10px] ${cls}`}>{children}</span>;
}

function statePill(job: JobView) {
    const state = workState(job);
    return <Pill tone={state.tone === 'attention' ? 'wait' : state.tone === 'working' ? 'busy' : state.tone === 'done' ? 'on' : 'off'}>{state.label}</Pill>;
}

/** Activity that is not a job (code changes, inboxes, articles) still belongs to someone: code to Engineering. */
function activityMember(item: ActivityItem): TeamRole | null {
    return item.kind === 'build' ? 'engineering' : null;
}

/** Choices made by clicking, kept until the person changes them; otherwise sections open when they hold something waiting. */
function useOpen() {
    const [open, setOpen] = useState<Record<string, boolean>>({});
    return {
        is: (key: string, byDefault: boolean) => open[key] ?? byDefault,
        set: (key: string, value: boolean) => setOpen((current) => ({ ...current, [key]: value })),
    };
}

import JobPanel from './WorkPanel';
export { default as JobPanel } from './WorkPanel';

// ---------- The board ----------

interface Company { id: string; name: string; jobs: JobView[]; activity: ActivityItem[] }

export default function WorkBoard({ jobs, activity, names, selected, createdId, onChange }: {
    jobs: JobView[];
    /** Work outside jobs that needs a person or failed (code changes, inboxes). */
    activity: ActivityItem[];
    names: Map<string, string>;
    selected: string;
    createdId: string | null;
    onChange: (job: JobView) => void;
}) {
    const wm = useWindowManager();
    const open = useOpen();
    const [focus, setFocus] = useState<{ jobId: string; target: QueueItem['target']; at: number } | null>(null);

    const queue = useMemo(() => jobs.flatMap((job) => (job.attentionDismissed ? [] : queueFor(job)).map((item) => ({ item, job }))).sort((a, b) => a.item.since.localeCompare(b.item.since)), [jobs]);
    const waitingActivity = activity.filter((item) => item.group === 'you' || item.group === 'failed');

    const companies = useMemo(() => {
        const map = new Map<string, Company>();
        const get = (id: string, fallback?: string | null) => {
            if (!map.has(id)) map.set(id, { id, name: names.get(id) || fallback || 'Organization', jobs: [], activity: [] });
            return map.get(id)!;
        };
        for (const job of jobs) get(job.companyId, job.companyName).jobs.push(job);
        for (const item of activity) get(item.companyId || 'organization', item.companyName).activity.push(item);
        if (selected !== 'all') get(selected);
        const waiting = (c: Company) => c.jobs.reduce((n, j) => n + (j.attentionDismissed ? [] : queueFor(j)).length, 0) + c.activity.filter((a) => a.group === 'you' || a.group === 'failed').length;
        return [...map.values()].map((c) => ({ ...c, waiting: waiting(c) })).sort((a, b) => Number(b.waiting > 0) - Number(a.waiting > 0) || a.name.localeCompare(b.name));
    }, [jobs, activity, names, selected]);

    const openItem = (job: JobView, item: QueueItem) => {
        open.set(`c:${job.companyId}`, true);
        open.set(`m:${job.companyId}:${memberOf(job)}`, true);
        open.set(`j:${job.id}`, true);
        setFocus((current) => ({ jobId: job.id, target: item.target, at: (current?.at ?? 0) + 1 }));
    };
    useEffect(() => {
        if (!focus) return;
        const el = document.getElementById(`work-job-${focus.jobId}`);
        el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, [focus]);

    return (
        <div className="space-y-4">
            {queue.length || waitingActivity.length ? (
                <section className="overflow-hidden rounded-lg border border-amber-400/30" aria-label="Needs you">
                    <h3 className="flex items-center gap-2 border-b border-border bg-amber-400/5 px-3 py-2 text-sm font-medium">
                        <span className="flex-1">Needs you</span>
                        <span className="text-[11px] font-normal text-text-secondary">Oldest first</span>
                        <Pill tone="wait">{queue.length + waitingActivity.length}</Pill>
                    </h3>
                    <ul className="divide-y divide-border">
                        {queue.map(({ item, job }) => (
                            <li key={item.key} className="flex items-center gap-3 px-3 py-2.5">
                                <Member role={memberOf(job)} />
                                <div className="min-w-0 flex-1">
                                    <p className="text-sm">{item.label}</p>
                                    <p className="truncate text-[11px] text-text-secondary">{job.companyName} · {memberName(memberOf(job))} · {job.design?.title ?? job.request}</p>
                                </div>
                                <button type="button" className="ui-button" onClick={() => openItem(job, item)}>Open</button>
                            </li>
                        ))}
                        {waitingActivity.map((item) => (
                            <li key={item.id} className="flex items-center gap-3 px-3 py-2.5">
                                <Member role={activityMember(item)} />
                                <div className="min-w-0 flex-1">
                                    <p className="text-sm">{item.title}</p>
                                    <p className="truncate text-[11px] text-text-secondary">{item.companyName ? `${item.companyName} · ` : ''}{item.detail}</p>
                                </div>
                                <button type="button" className="ui-button" onClick={() => wm.open(item.open.window, item.open.payload ? { payload: item.open.payload } : undefined)}>Open</button>
                            </li>
                        ))}
                    </ul>
                </section>
            ) : <p className="rounded-lg border border-border px-3 py-2.5 text-sm text-text-secondary">Nothing needs you right now.</p>}

            {companies.map((company) => {
                const companyKey = `c:${company.id}`;
                const companyOpen = open.is(companyKey, company.waiting > 0 || selected === company.id || company.jobs.some((j) => j.id === createdId));
                const members = new Map<TeamRole | 'other', { jobs: JobView[]; activity: ActivityItem[] }>();
                for (const job of company.jobs) {
                    const role = memberOf(job);
                    if (!members.has(role)) members.set(role, { jobs: [], activity: [] });
                    members.get(role)!.jobs.push(job);
                }
                for (const item of company.activity) {
                    const role = activityMember(item) ?? 'other';
                    if (!members.has(role)) members.set(role, { jobs: [], activity: [] });
                    members.get(role)!.activity.push(item);
                }
                const order = [...members.entries()].sort((a, b) => (a[0] === 'other' ? 1 : b[0] === 'other' ? -1 : TEAM_ROLES.indexOf(a[0]) - TEAM_ROLES.indexOf(b[0])));
                return (
                    <section key={company.id} className="overflow-hidden rounded-lg border border-border">
                        <button type="button" aria-expanded={companyOpen} onClick={() => open.set(companyKey, !companyOpen)} className="flex w-full items-center gap-3 bg-background-elevated/40 px-3 py-2.5 text-left hover:bg-background-elevated">
                            <span aria-hidden="true" className="w-3 text-text-secondary">{companyOpen ? '▾' : '▸'}</span>
                            <strong className="min-w-0 flex-1 truncate text-sm">{company.name}</strong>
                            <span className="text-[11px] text-text-secondary">{company.jobs.length} job{company.jobs.length === 1 ? '' : 's'}</span>
                            {company.waiting ? <Pill tone="wait">{company.waiting} need{company.waiting === 1 ? 's' : ''} you</Pill> : null}
                        </button>
                        {companyOpen ? (
                            <ul className="divide-y divide-border">
                                {order.map(([role, group]) => {
                                    const memberKey = `m:${company.id}:${role}`;
                                    const waiting = group.jobs.reduce((n, j) => n + (j.attentionDismissed ? [] : queueFor(j)).length, 0) + group.activity.filter((a) => a.group === 'you' || a.group === 'failed').length;
                                    const working = group.jobs.some((j) => jobIsBusy(j)) || group.activity.some((a) => a.group === 'working');
                                    const memberOpen = open.is(memberKey, waiting > 0 || group.jobs.some((j) => j.id === createdId));
                                    const title = role === 'other' ? 'Other work' : memberName(role);
                                    return (
                                        <li key={role}>
                                            <button type="button" aria-expanded={memberOpen} onClick={() => open.set(memberKey, !memberOpen)} className="flex w-full items-center gap-3 px-3 py-2.5 text-left hover:bg-background-elevated/40">
                                                <span aria-hidden="true" className="w-3 text-text-secondary">{memberOpen ? '▾' : '▸'}</span>
                                                <Member role={role === 'other' ? null : role} />
                                                <span className="min-w-0 flex-1">
                                                    <span className="block text-sm">{title}</span>
                                                    <span className="block truncate text-[11px] text-text-secondary">{role === 'other' ? 'Inboxes, articles and site crawls' : TEAM[role].remit}</span>
                                                </span>
                                                {working ? <Pill tone="busy">Working</Pill> : null}
                                                {waiting ? <Pill tone="wait">{waiting} need{waiting === 1 ? 's' : ''} you</Pill> : <span className="text-[11px] text-text-secondary">{group.jobs.length} job{group.jobs.length === 1 ? '' : 's'}</span>}
                                            </button>
                                            {memberOpen ? (
                                                <ul className="divide-y divide-border border-t border-border bg-background-elevated/10">
                                                    {group.jobs.map((job) => {
                                                        const jobKey = `j:${job.id}`;
                                                        const jobOpen = open.is(jobKey, job.id === createdId);
                                                        const count = (job.attentionDismissed ? [] : queueFor(job)).length;
                                                        const mode = modeLine(job);
                                                        return (
                                                            <li key={job.id} id={`work-job-${job.id}`} className="scroll-mt-2">
                                                                <button type="button" aria-expanded={jobOpen} onClick={() => open.set(jobKey, !jobOpen)} className="flex w-full items-center gap-2 py-2.5 pl-4 pr-3 text-left hover:bg-background-elevated/40 sm:pl-9">
                                                                    <span aria-hidden="true" className="w-3 text-text-secondary">{jobOpen ? '▾' : '▸'}</span>
                                                                    <span className="min-w-0 flex-1">
                                                                        <span className="block truncate text-sm">{job.design?.title ?? job.request}</span>
                                                                        <span className="block truncate text-[11px] text-text-secondary">{jobLine(job, scheduleLabel(job.design?.schedule))}{mode ? ` · ${mode}` : ''}</span>
                                                                    </span>
                                                                    {count ? <Pill tone="wait">{count} waiting</Pill> : null}
                                                                    {statePill(job)}
                                                                </button>
                                                                {jobOpen ? <JobPanel key={focus?.jobId === job.id ? focus.at : 0} job={job} focus={focus?.jobId === job.id ? focus.target : undefined} onChange={onChange} /> : null}
                                                            </li>
                                                        );
                                                    })}
                                                    {group.activity.map((item) => (
                                                        <li key={item.id}>
                                                            <button type="button" onClick={() => wm.open(item.open.window, item.open.payload ? { payload: item.open.payload } : undefined)} className="flex w-full items-center gap-2 py-2.5 pl-4 pr-3 text-left hover:bg-background-elevated/40 sm:pl-9">
                                                                <span aria-hidden="true" className="w-3" />
                                                                <span className="min-w-0 flex-1">
                                                                    <span className="block truncate text-sm">{item.title}</span>
                                                                    <span className="block truncate text-[11px] text-text-secondary">{item.detail}</span>
                                                                </span>
                                                                <Pill tone={item.group === 'you' ? 'wait' : item.group === 'failed' ? 'bad' : item.group === 'working' ? 'busy' : 'on'}>{item.status}</Pill>
                                                            </button>
                                                        </li>
                                                    ))}
                                                </ul>
                                            ) : null}
                                        </li>
                                    );
                                })}
                                {!order.length ? <li className="px-3 py-2.5 text-sm text-text-secondary">No jobs yet.</li> : null}
                            </ul>
                        ) : null}
                    </section>
                );
            })}
        </div>
    );
}
