import type { JobView } from '@/components/os/modules/jobs/JobPrimitives';

/** Execution and review state, deliberately independent from the recurring schedule. */
export function workState(job: Pick<JobView, 'status' | 'runs' | 'error' | 'opportunities' | 'publishing' | 'waitingForPlanBudget'>): { label: string; tone: 'quiet' | 'working' | 'attention' | 'done' } {
    if (job.status === 'archived' || job.status === 'rejected') return { label: job.status === 'archived' ? 'Archived' : 'Declined', tone: 'quiet' };
    if (job.waitingForPlanBudget) return { label: 'Waiting for budget', tone: 'quiet' };
    if (job.runs.some(r => r.status === 'running') || job.status === 'designing' || job.opportunities?.some(o => ['queued', 'submitting'].includes(o.submission?.state ?? '')) || job.publishing?.ready?.some(d => d.status === 'publishing')) return { label: 'Working', tone: 'working' };
    if (job.publishing?.ready?.some(d => d.status === 'uncertain')) return { label: 'Check delivery confirmation', tone: 'attention' };
    if (job.status === 'needs_answers') return { label: 'Needs your answers', tone: 'attention' };
    if (job.runs.some(r => r.status === 'needs_review' && !job.opportunities?.some(o => o.runId === r.id)) || job.publishing?.ready?.some(d => d.status === 'ready')) return { label: 'Needs your review', tone: 'attention' };
    if (job.error || job.status === 'failed') return { label: 'Blocked · needs attention', tone: 'attention' };
    if (job.runs[0]?.status === 'failed') return { label: 'Latest run failed', tone: 'attention' };
    if (job.status === 'proposed') return { label: 'Review the approach', tone: 'attention' };
    if (job.opportunities?.some(o => ['recommended', 'approved'].includes(o.status))) return { label: 'Needs your decision', tone: 'attention' };
    if (job.status === 'testing') return { label: 'Preparing sample', tone: 'working' };
    if (job.status === 'done') return { label: 'Completed', tone: 'done' };
    if (job.status === 'paused') return { label: 'Paused', tone: 'quiet' };
    return { label: job.runs[0]?.status === 'completed' ? 'Latest result completed' : 'Ready for next run', tone: 'quiet' };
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
