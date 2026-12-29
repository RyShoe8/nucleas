import { failureRequest } from './failure';
import { PLATFORM_LABEL } from '@/lib/publishing/config';
import type { JobView } from '@/lib/jobs/jobs';

type WorkSummary = Pick<JobView, 'status' | 'runs' | 'error' | 'opportunities' | 'publishing' | 'waitingForPlanBudget' | 'planRetryAt'> & Partial<Pick<JobView, 'nextRunAt'>> & {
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
    if (job.planRetryAt) return { label: 'Waiting for a model', tone: 'quiet' };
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

export type JobStateName = 'Working' | 'Needs you' | 'On schedule' | 'Paused' | 'Done';

const at = (iso: string) => new Date(iso).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

/**
 * Every job is in exactly one of five states, everywhere it is shown. `detail` is what lists add after it (the last
 * outcome, the goal, or what is being asked); `sentence` is the job window's one line on where the job stands.
 * `asks` are the things waiting on a person, oldest first, in plain words.
 */
export function jobState(job: WorkSummary, { asks = [], owner = 'The team', includeGoal = true }: { asks?: string[]; owner?: string; includeGoal?: boolean } = {}): { name: JobStateName; tone: 'quiet' | 'working' | 'attention' | 'done'; detail: string; sentence: string } {
    const state = executionState(job);
    const goal = includeGoal ? goalLabel(job) : '';
    const outcome = lastOutcome(job);
    const details = (...parts: string[]) => parts.filter(Boolean).join(' · ');
    const next = job.nextRunAt ? at(job.nextRunAt) : '';
    const closed = ['done', 'archived', 'rejected'].includes(job.status);
    if (state.tone === 'working') return { name: 'Working', tone: 'working', detail: goal,
        sentence: job.status === 'designing' ? `${owner} is preparing a plan for you to approve.` : `${owner} is working on it. You can leave this screen.` };
    if (state.tone === 'attention' || (asks.length > 0 && !closed && job.status !== 'paused')) {
        const more = asks.length - 1;
        return { name: 'Needs you', tone: 'attention', detail: asks[0] ? details(asks[0], goal) : details(state.label === 'Needs your review' || state.label === 'Needs your decision' ? '' : state.label, outcome, goal),
            sentence: asks[0] ? `${asks[0]}.${more > 0 ? ` ${more} more ${more === 1 ? 'thing waits' : 'things wait'} after that.` : ''}`
                : state.label === 'Check delivery confirmation' ? 'Nucleas could not confirm that the last post went out. Check it below.'
                : `${owner} is stuck and needs your help. The reason is below.` };
    }
    if (closed) return { name: 'Done', tone: 'done', detail: job.status === 'archived' ? 'Archived' : job.status === 'rejected' ? 'Declined' : details(outcome, goal),
        sentence: job.status === 'archived' ? 'This job was removed from active work. Its results are kept.' : job.status === 'rejected' ? 'You declined this plan, so nothing runs.' : 'This job is finished. The result is below.' };
    if (job.planRetryAt) return { name: 'Paused', tone: 'quiet', detail: state.label, sentence: 'Planning will resume automatically. Your request is saved.' };
    if (job.waitingForPlanBudget) return { name: 'Paused', tone: 'quiet', detail: state.label, sentence: 'Waiting for room in the monthly AI budget. It carries on by itself after that.' };
    if (job.status === 'paused') return { name: 'Paused', tone: 'quiet', detail: goal, sentence: 'Paused. Nothing runs until you switch it back on in Details.' };
    if (job.design?.schedule?.kind === 'once' && job.runs[0]?.status === 'completed') return { name: 'Done', tone: 'done', detail: details(outcome, goal), sentence: 'This job is finished. The result is below.' };
    const failed = job.runs[0]?.status === 'failed';
    const upcoming = next ? `next run is ${next}` : '';
    return { name: 'On schedule', tone: 'quiet', detail: details(failed ? 'last run did not finish, trying again' : outcome, goal),
        sentence: failed ? `The last run did not finish. ${owner} tries again${next ? ` ${next}` : ' on the next run'}.`
            : `Nothing for you to do.${upcoming ? ` The ${upcoming}.` : ''}` };
}

/** A job's state as one line, for lists. */
export function stateLine(job: WorkSummary, options?: Parameters<typeof jobState>[1]) {
    const state = jobState(job, options);
    return [state.name, state.detail].filter(Boolean).join(' · ');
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
