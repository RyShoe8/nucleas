'use client';
import { useState } from 'react';
import { PLATFORM_LABEL } from '@/lib/publishing/config';
import type { JobView } from '../JobPrimitives';
import ReadyPostCard from './ReadyPostCard';

/** Waiting posts, one at a time: the one asked for first, then Next and Previous. */
export default function DeliveryStepper({ job, focusId, onChange }: { job: JobView; focusId?: string; onChange: (job: JobView) => void }) {
    const ready = (job.publishing?.ready ?? []).filter((d) => d.status === 'ready' || d.status === 'publishing' || d.id === focusId);
    const focusAt = focusId ? ready.findIndex((d) => d.id === focusId) : -1;
    // Remounted (by key) when a different waiting post is asked for, so it starts there.
    const [index, setIndex] = useState(Math.max(0, focusAt));
    const handled = focusId && focusAt < 0 ? job.publishing?.recent.find(d => d.id === focusId) : undefined;
    const notice = focusId && focusAt < 0 ? <p role="status" className="text-sm text-text-secondary">
        {handled ? `${PLATFORM_LABEL[handled.platform]}: ${handled.status === 'posted' ? 'already posted' : handled.status === 'skipped' ? 'skipped' : 'no longer waiting'}.` : 'The linked post is no longer waiting.'}
        {handled?.postedUrl && <> <a className="text-primary underline" href={handled.postedUrl} target="_blank" rel="noreferrer">View live post ↗</a></>}
        {ready.length > 0 ? ' Remaining posts are below.' : ' Check History for earlier results.'}
    </p> : null;
    if (!ready.length) return notice;
    const at = Math.min(index, ready.length - 1);
    const delivery = ready[at];
    return (
        <section className="space-y-2">
            {notice}
            <div className="flex items-center gap-2 text-xs text-text-secondary">
                <span className="min-w-0 flex-1 truncate">{ready.length > 1 ? `${at + 1} of ${ready.length} · ` : ''}{delivery.itemTitle}</span>
                {ready.length > 1 ? <>
                    <button type="button" className="ui-button" disabled={at === 0} onClick={() => setIndex(at - 1)} aria-label="Previous waiting post">Previous</button>
                    <button type="button" className="ui-button" disabled={at === ready.length - 1} onClick={() => setIndex(at + 1)} aria-label="Next waiting post">Next</button>
                </> : null}
            </div>
            <ReadyPostCard key={delivery.id} jobId={job.id} delivery={delivery} subreddit={job.companySubreddit ?? null} formUrl={job.publishing?.admin?.formUrl ?? null} onChange={onChange} />
        </section>
    );
}
