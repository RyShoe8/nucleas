'use client';
import { useEffect, useState } from 'react';
import { visibleInterval } from '@/lib/os/visibleInterval';
import { usePersonalAttention } from '@/hooks/os/usePersonalAttention';
import { TEAM, teamRoleFor, type TeamRole } from '@/lib/companies/teamRoles';
import { goalLabel, jobState, stateLine, workState } from '@/lib/work/presentation';
import { queueFor } from '../jobs/workQueue';
import type { JobView } from '../workspace/workTypes';
import type { AttentionItem } from '@/lib/attention/types';

export interface Mate { role: TeamRole; name: string; look?: Record<string, string> | null }

/** Every company's jobs, the organization's teammates and what waits on this person, kept fresh while on screen. */
export function useTeamWork(active = true) {
  const [jobs, setJobs] = useState<JobView[] | null>(null), [mates, setMates] = useState<Mate[]>([]), [error, setError] = useState('');
  const attention = usePersonalAttention(active);
  useEffect(() => {
    if (!active) return;
    let live = true;
    const load = async () => {
      try {
        const r = await fetch('/api/os/jobs?all=0', { cache: 'no-store' }); const b = await r.json();
        if (!r.ok) throw Error(b.error ?? 'Could not load work.');
        if (live) { setJobs(b.jobs); setError(''); }
      } catch (e) { if (live) setError(e instanceof Error ? e.message : 'Could not load work.'); }
    };
    const loadMates = () => fetch('/api/os/teammates', { cache: 'no-store' }).then(r => r.ok ? r.json() : null).then(d => { if (live && d) setMates(d.teammates); }).catch(() => undefined);
    queueMicrotask(() => { void load(); void loadMates(); });
    const stop = visibleInterval(() => void load(), 15_000);
    window.addEventListener('nucleas:jobs-changed', load);
    return () => { live = false; stop(); window.removeEventListener('nucleas:jobs-changed', load); };
  }, [active]);
  return { jobs, mates, attention, error };
}

export const nameOf = (mates: Mate[], role: TeamRole) => mates.find(m => m.role === role)?.name ?? TEAM[role].name;
export const firstName = (name: string) => name.split(' ')[0];

/** One job's place in a teammate's day: what is happening now and what it waits on. */
export function jobLine(job: JobView, { separateGoal = false } = {}) {
  const { tone } = jobState(job), state = { tone, label: stateLine(job, { includeGoal: !separateGoal, asks: queueFor(job).map(item => item.label) }) };
  const run = job.runs[0];
  const running = run?.status === 'running';
  const goal = goalLabel(job);
  return { state, goal, running, percent: running ? run.progressState.percent : null, step: running ? [run.progressState.label, !separateGoal && goal].filter(Boolean).join(' · ') : null, role: teamRoleFor(job) };
}

/** Jobs for some roles, the one in front (working, then waiting on a person, then the rest) first. */
export function jobsFor(jobs: JobView[] | null, roles: readonly string[]) {
  const rank = (j: JobView) => { const s = workState(j).tone; return s === 'working' ? 0 : s === 'attention' ? 1 : s === 'quiet' ? 2 : 3; };
  return (jobs ?? []).filter(j => !j.responsibilityId && roles.includes(teamRoleFor(j)) && !['archived', 'rejected'].includes(j.status) && !j.attentionDismissed)
    .sort((a, b) => rank(a) - rank(b) || (b.lastRunAt ?? b.updatedAt).localeCompare(a.lastRunAt ?? a.updatedAt));
}

/** Requests waiting on this person about these jobs (or, when a request names no job, from that teammate). */
export function attentionFor(items: AttentionItem[], jobs: JobView[], names: string[]) {
  const ids = new Set(jobs.map(j => j.id));
  return items.filter(i => (i.payload.jobId && ids.has(i.payload.jobId)) || (!i.payload.jobId && names.includes(i.employeeName)));
}

export function money(micros: number) {
  return `$${(micros / 1_000_000).toFixed(micros >= 100_000_000 ? 0 : 2)}`;
}

export function ago(iso: string | null | undefined) {
  if (!iso) return '';
  const mins = Math.round((Date.now() - new Date(iso).getTime()) / 60_000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  const h = Math.round(mins / 60);
  return h < 48 ? `${h} h ago` : `${Math.round(h / 24)} days ago`;
}

