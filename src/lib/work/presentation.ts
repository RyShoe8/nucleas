import type { JobView } from '@/components/os/modules/jobs/JobPrimitives';
import { failureRequest } from './failure';
import { PLATFORM_LABEL } from '@/lib/publishing/config';

type WorkSummary = Pick<JobView, 'status' | 'runs' | 'error' | 'opportunities' | 'publishing' | 'waitingForPlanBudget'> & Partial<Pick<JobView, 'nextRunAt'>> & {
    design?: { skill?: string; schedule?: { kind: string; goal?: { period: string } } } | null;
    goalProgress?: { completed: number; target: number } | null;
};

export function goalLabel(job: Pick<WorkSummary, 'design' | 'goalProgress'>) {
    const schedule = job.design?.schedule;
    const progress = job.goalProgress;
    if (schedule?.kind !== 'goal' || !schedule.goal || !progress || progress.target <= 0) return '';
    const noun = job.design?.skill === 'link_building' ? 'link' : 'result';
    return `${progress.completed}/${progress.target} ${noun}${progress.target === 1 ? '' : 's'} this ${schedule.goal.period}`;
}

/** Legacy campaign rows predate delivery IDs. Require a unique match within that run. */
export function hasPostedReceipt(job: WorkSummary, values: Record<string, unknown>) {
    const run = job.runs[0];
    if (!run || run.dryRun || !job.publishing?.recent?.length) return false;
    const matches = job.publishing.recent.filter(post => {
        if (post.status !== 'posted' || PLATFORM_LABEL[post.platform] !== values.platform) return false;
        if (values.delivery_id) return values.delivery_id === post.id;
        const source = job.publishing?.source;
        const launch = source?.type === 'site' && source.publishedGames;
        return run.finishedAt && post.createdAt >= run.startedAt && post.createdAt <= run.finishedAt
            && post.link && post.link === values.target_url && (post.body === values.post_copy ||
                (launch && run.output?.records.filter(row => row.values.platform === values.platform && row.values.target_url === post.link).length === 1));
    });
    return matches.length === 1;
}

/** Run output describes the last check. Only the scheduler awards goal credit. */
function lastOutcome(job: WorkSummary) {
    const run = job.runs[0];
    if (run?.status !== 'completed') return '';
    const rows = run.output?.records;
    if (!rows) return run.dryRun ? 'Sample completed' : 'Run completed';
    const count = rows.length;
    const prefix = run.dryRun ? 'Sample · ' : '';
    const skill = job.design?.skill;
    if (skill === 'link_building') {
        const matches = job.opportunities?.filter(o => o.runId === run.id) ?? [];
        const submitted = matches.filter(o => o.status === 'submitted').length;
        const live = matches.filter(o => o.status === 'live').length;
        if (submitted || live) return prefix + [submitted && `${submitted} submitted`, live && `${live} live`].filter(Boolean).join(' · ');
        return prefix + (count ? `${count} opportunit${count === 1 ? 'y' : 'ies'} found` : 'No new link opportunities');
    }
    if (skill === 'signature_outreach') return prefix + (count ? `${count} signature${count === 1 ? '' : 's'} prepared` : 'No qualified prospect found');
    if (skill === 'social_publish') {
        const source = job.publishing?.source;
        if (!count) {
            if (source?.type === 'site' && source.publishedGames) return prefix + 'No new game campaigns';
            if (source?.type === 'mailbox' && /^deals?$/i.test(source.noun)) return prefix + 'No new deals';
            return prefix + 'No new posts';
        }
        const delivered = rows.filter(r => r.values.status === 'Posted' || hasPostedReceipt(job, r.values));
        const posted = delivered.length;
        const added = delivered.filter(r => r.values.platform === 'Admin').length;
        const uncertain = rows.filter(r => r.values.status === 'Awaiting delivery confirmation' && !delivered.includes(r)).length;
        const drafts = count - posted - uncertain;
        return prefix + [
            posted > added && `${posted - added} posted`,
            added && `${added} added`,
            uncertain && `${uncertain} unconfirmed`,
            drafts && `${drafts} draft${drafts === 1 ? '' : 's'} prepared`,
        ].filter(Boolean).join(' · ');
    }
    return prefix + (count ? `${count} result${count === 1 ? '' : 's'}` : 'No new results');
}

export function workState(job: WorkSummary, { includeGoal = true } = {}) {
    const state = executionState(job);
    if (job.status === 'archived' || job.status === 'rejected') return state;
    const review = state.label === 'Needs your decision' || state.label === 'Needs your review';
    const outcome = (state.tone === 'quiet' || review) && job.status !== 'paused' && !job.waitingForPlanBudget ? lastOutcome(job) : '';
    const goal = includeGoal ? goalLabel(job) : '';
    return { ...state, label: [review || !outcome ? state.label : '', outcome, goal].filter(Boolean).join(' · ') };
}

function executionState(job: WorkSummary): { label: string; tone: 'quiet' | 'working' | 'attention' | 'done' } {
    if (job.status === 'archived' || job.status === 'rejected') return { label: job.status === 'archived' ? 'Archived' : 'Declined', tone: 'quiet' };
    if (job.waitingForPlanBudget) return { label: 'Waiting for budget', tone: 'quiet' };
    if (job.runs.some(r => r.status === 'running') || job.status === 'designing' || job.opportunities?.some(o => ['queued', 'submitting'].includes(o.submission?.state ?? '')) || job.publishing?.ready?.some(d => d.status === 'publishing')) return { label: 'Working', tone: 'working' };
    if (job.publishing?.ready?.some(d => d.status === 'uncertain')) return { label: 'Check delivery confirmation', tone: 'attention' };
    if (job.status === 'needs_answers') return { label: 'Needs your answers', tone: 'attention' };
    if (job.runs.some(r => r.status === 'needs_review' && !job.opportunities?.some(o => o.runId === r.id)) || job.publishing?.ready?.some(d => d.status === 'ready')) return { label: 'Needs your review', tone: 'attention' };
    if (job.error || job.status === 'failed') return { label: 'Blocked · needs attention', tone: 'attention' };
    const failed = job.runs[0]?.status === 'failed';
    if (failed && (job.runs[0].dryRun || job.status === 'proposed' || failureRequest(job.runs, job.nextRunAt))) return { label: 'Latest run failed', tone: 'attention' };
    if (job.status === 'proposed') return { label: 'Review the approach', tone: 'attention' };
    if (job.opportunities?.some(o => ['recommended', 'approved'].includes(o.status) && !o.submission?.movedOn)) return { label: 'Needs your decision', tone: 'attention' };
    if (job.status === 'testing') return { label: 'Preparing sample', tone: 'working' };
    if (job.status === 'done') return { label: 'Completed', tone: 'done' };
    if (job.status === 'paused') return { label: 'Paused', tone: 'quiet' };
    if (failed) return { label: 'Last run did not finish · trying again', tone: 'quiet' };
    return { label: 'Ready for next run', tone: 'quiet' };
}

export function resultDecision(job: Pick<JobView, 'design'>, dryRun: boolean) {
    switch (job.design?.skill) {
        case 'casino_discovery': return { label: 'Approve & add admin drafts', detail: 'Adds these casinos to Frugal Gambler as drafts. Does not publish them.' };
        case 'brand_voice': return { label: 'Save Voice draft', detail: 'Saves an editable Voice draft. Approve it in the Voice editor before it guides content.' };
        case 'marketing_plan': return { label: 'Save marketing plan draft', detail: 'Saves the plan for editing. Approving that plan is a separate decision before execution work is proposed.' };
        case 'seo_brief': return { label: 'Save SEO brief', detail: 'Saves the brief for editing. Does not change your website.' };
        case 'link_building': return { label: 'Approve recommendations', detail: 'Approves these recommendations. Your separate link submission settings determine whether supported free listings are queued.' };
        default: return { label: dryRun && job.design?.schedule.kind !== 'once' ? 'Approve sample & enable schedule' : 'Approve result', detail: dryRun && job.design?.schedule.kind !== 'once' ? 'Keeps this sample and enables the agreed schedule. Future results follow your review settings.' : 'Keeps this result in Nucleas. It does not publish or verify a live page.' };
    }
}
