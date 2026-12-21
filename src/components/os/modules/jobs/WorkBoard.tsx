'use client';

import { useMemo, useState } from 'react';
import { stateLine, workState } from '@/lib/work/presentation';
import { useOpenJob } from './JobRow';
import { NeedsYouCard } from '../workspace/NeedsYouCard';
import type { ActivityItem } from '@/lib/activity/types-client';
import { TEAM_ROLES, type TeamRole } from '@/lib/companies/teamRoles';
import { useWindowManager } from '@/hooks/os/useWindowManager';
import { jobIsBusy, scheduleLabel, workHeading, type JobView } from './JobPrimitives';
import { jobLine, memberName, memberOf, queueFor } from './workQueue';

/** Marketing's and Content's job list: what needs you first, then each company's team members and the jobs they own. */

function Pill({ tone, children }: { tone: 'wait' | 'on' | 'off' | 'busy' | 'bad'; children: React.ReactNode }) {
    const cls = { wait: 'border-amber-400/40 text-amber-300', on: 'border-emerald-400/40 text-emerald-300', off: 'border-border text-text-secondary', busy: 'border-sky-400/40 text-sky-300', bad: 'border-red-400/40 text-red-300' }[tone];
    return <span className={`shrink-0 whitespace-nowrap rounded-full border px-2 py-0.5 text-[10px] ${cls}`}>{children}</span>;
}

function statePill(job: JobView) {
    const state = workState(job);
    return <Pill tone={state.tone === 'attention' ? 'wait' : state.tone === 'working' ? 'busy' : state.tone === 'done' ? 'on' : 'off'}>{stateLine(job)}</Pill>;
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

export { default as JobPanel } from './WorkPanel';

// ---------- The board ----------

interface Company { id: string; name: string; jobs: JobView[]; activity: ActivityItem[] }

export default function WorkBoard({ jobs, activity, names, selected, createdId }: {
    jobs: JobView[];
    /** Work outside jobs that needs a person or failed (code changes, inboxes). */
    activity: ActivityItem[];
    names: Map<string, string>;
    selected: string;
    createdId: string | null;
}) {
    const wm = useWindowManager();
    const openJob = useOpenJob();
    const open = useOpen();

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

    return (
        <div className="space-y-4">
            {queue.length || waitingActivity.length ? (
                <section className="space-y-3" aria-label="Needs you">
                    <h3 className="text-sm font-semibold">Needs you · {queue.length + waitingActivity.length}</h3>
                    {queue.map(({ item, job }) => <NeedsYouCard key={item.key} title={item.label} who={job.ownerName ?? memberName(memberOf(job))} role={memberOf(job)} company={job.companyName} since={item.since} detail={workHeading(job)} onOpen={() => openJob(job, item.target)} />)}
                    {waitingActivity.map((item) => <NeedsYouCard key={item.id} title={item.title} company={item.companyName ?? undefined} role={activityMember(item) ?? undefined} detail={item.detail} onOpen={() => wm.open(item.open.window, item.open.payload ? { payload: item.open.payload } : undefined)} />)}
                </section>
            ) : <p className="rounded-lg border border-border px-3 py-2.5 text-sm text-text-secondary">Nothing needs you right now.</p>}

            {companies.map((company) => {
                const companyKey = `c:${company.id}`;
                const companyOpen = open.is(companyKey, company.waiting > 0 || selected === company.id || company.jobs.some((j) => j.id === createdId || jobIsBusy(j)));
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
                            <span className="text-[11px] text-text-secondary">{company.jobs.length} work item{company.jobs.length === 1 ? '' : 's'}</span>
                            {company.waiting ? <Pill tone="wait">{company.waiting} need{company.waiting === 1 ? 's' : ''} you</Pill> : null}
                        </button>
                        {companyOpen ? (
                            <ul className="divide-y divide-border">
                                {order.map(([role, group]) => {
                                    const waiting = group.jobs.reduce((n, j) => n + (j.attentionDismissed ? [] : queueFor(j)).length, 0) + group.activity.filter((a) => a.group === 'you' || a.group === 'failed').length;
                                    const title = role === 'other' ? 'Other work' : memberName(role);
                                    return (
                                        <li key={role}>
                                            <div className="flex items-center gap-2 px-3 py-2 text-xs text-text-secondary"><span>{title}</span>{waiting > 0 && <span>· {waiting} need you</span>}</div>
                                                <ul className="divide-y divide-border border-t border-border bg-background-elevated/10">
                                                    {[false, true].map(history => {
                                                        const items = group.jobs.filter(job => (['done', 'rejected', 'archived'].includes(job.status) && !jobIsBusy(job) && !queueFor(job).length) === history);
                                                        if (!items.length) return null;
                                                        const rows = items.map((job) => {
                                                        const count = (job.attentionDismissed ? [] : queueFor(job)).length;
                                                        return (
                                                            <li key={job.id} id={`work-job-${job.id}`} className="scroll-mt-2">
                                                                <button type="button" onClick={() => openJob(job)} className="flex w-full items-center gap-2 py-2.5 pl-4 pr-3 text-left hover:bg-background-elevated/40 sm:pl-9">
                                                                    <span className="min-w-0 flex-1">
                                                                        <span className="block truncate text-sm">{job.design?.title ?? job.request}</span>
                                                                        <span className="block truncate text-[11px] text-text-secondary">{job.ownerName ? `${job.ownerName} · ` : ''}{jobLine(job, scheduleLabel(job.design?.schedule))}</span>
                                                                    </span>
                                                                    {count ? <Pill tone="wait">{count} waiting</Pill> : null}
                                                                    {statePill(job)}
                                                                </button>
                                                            </li>
                                                        );
                                                        });
                                                        return history ? <li key="history"><details open={items.some(job => job.id === createdId)} className="border-t border-border"><summary className="cursor-pointer px-4 py-3 text-sm text-text-secondary">Completed & declined · {items.length}</summary><ul>{rows}</ul></details></li> : rows;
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
