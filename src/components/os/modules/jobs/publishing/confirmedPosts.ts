import type { JobView } from '../JobPrimitives';

// A saved receipt wins over any older job snapshot, including an in-flight refresh.
export function withoutConfirmedPosts(job: JobView, confirmed: ReadonlySet<string>): JobView {
    const view = job.publishing;
    if (!view) return job;
    const posted = new Set(view.recent.filter(d => d.status === 'posted').map(d => d.id));
    const ready = view.ready.filter(d => d.status !== 'posted' && !confirmed.has(d.id) && !posted.has(d.id));
    return ready.length === view.ready.length ? job : { ...job, publishing: { ...view, ready } };
}
