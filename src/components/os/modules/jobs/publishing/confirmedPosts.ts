import type { JobView } from '../JobPrimitives';
import { createContext } from 'react';
import type { DeliveryView } from '@/lib/publishing/engine';

export const PostConfirmed = createContext<((post: DeliveryView) => void) | null>(null);

// A saved receipt wins over any older job snapshot, including an in-flight refresh.
export function withoutConfirmedPosts(job: JobView, confirmed: ReadonlyMap<string, DeliveryView>): JobView {
    const view = job.publishing;
    if (!view) return job;
    const posted = new Set(view.recent.filter(d => d.status === 'posted').map(d => d.id));
    const ready = view.ready.filter(d => d.status !== 'posted' && !confirmed.has(d.id) && !posted.has(d.id));
    const saved = [...confirmed.values()].filter(d => !posted.has(d.id)).reverse();
    if (!saved.length && ready.length === view.ready.length) return job;
    const recent = [...saved, ...view.recent.filter(d => !saved.some(s => s.id === d.id))];
    return { ...job, publishing: { ...view, ready, recent } };
}
