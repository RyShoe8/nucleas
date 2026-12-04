import type { JobRunView } from './JobPrimitives';

/** Follow the run returned by the server, including a failure that finishes before the next poll. */
export function requestedRunNotice(run: JobRunView | undefined): string {
    if (!run) return 'The new run was requested. Refreshing its saved status…';
    if (run.status === 'running') return `New run · ${run.progressState.label || 'Preparing the run'}`;
    if (run.status === 'failed') return `The new run stopped: ${run.error || 'See its failure details below.'}`;
    if (run.status === 'needs_review') return 'The new run finished. Its result is ready for review below.';
    if (run.status === 'completed') return `Check completed${run.finishedAt ? ` at ${new Date(run.finishedAt).toLocaleString()}` : ''}.${run.output?.summary ? ` ${run.output.summary}` : ' Its result is shown below.'}`;
    return 'The new run was declined. Its record remains in history.';
}
