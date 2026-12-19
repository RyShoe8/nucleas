'use client';
import {useSurfaceAction} from '@/lib/voice/desktopActions';
import { useState } from 'react';
import { PLATFORM_LABEL } from '@/lib/publishing/config';
import type { JobView } from '../JobPrimitives';
import ReadyPostCard from './ReadyPostCard';

/** Waiting posts, one at a time: the one asked for first, then Next and Previous. */
export default function DeliveryStepper({ job, focusId, onChange }: { job: JobView; focusId?: string; onChange: (job: JobView) => void }) {
    const ready = (job.publishing?.ready ?? []).filter((d) => d.status === 'ready' || d.status === 'publishing' || d.id === focusId);
    const focusAt = focusId ? ready.findIndex((d) => d.id === focusId) : -1;
    // Polling can insert new posts ahead of an open editor. Keep the same delivery
    // until it leaves the queue, then advance to the nearest remaining card.
    const [selection, select] = useState(() => ({ id: ready[Math.max(0, focusAt)]?.id, index: Math.max(0, focusAt) }));
    const current = ready.findIndex(d => d.id === selection.id);
    const at = current >= 0 ? current : Math.max(0, Math.min(selection.index, ready.length - 1));
    const delivery = ready[at];
    if (delivery && (selection.id !== delivery.id || selection.index !== at)) select({ id: delivery.id, index: at });
    const handled = focusId && focusAt < 0 ? job.publishing?.recent.find(d => d.id === focusId) : undefined;
    const notice = focusId && focusAt < 0 ? <p role="status" className="text-sm text-text-secondary">
        {handled ? `${PLATFORM_LABEL[handled.platform]}: ${handled.status === 'posted' ? 'already posted' : handled.status === 'skipped' ? 'skipped' : 'no longer waiting'}.` : 'The linked post is no longer waiting.'}
        {handled?.postedUrl && <> <a className="text-primary underline" href={handled.postedUrl} target="_blank" rel="noreferrer">View live post ↗</a></>}
        {ready.length > 0 ? ' Remaining posts are below.' : ' Check History for earlier results.'}
    </p> : null;
    const stepper=useSurfaceAction({
        id:'posts:'+job.id,
        match:t=>/^(?:show (?:me )?(?:the )?)?(?:next|previous)(?: post| draft| one)?$/i.test(t),
        execute(t){
            const index=at+(/next/i.test(t)?1:-1);
            if(stepper.current?.querySelector('textarea'))return {failed:true,message:'Save or cancel your edits first.'};
            if(!ready[index])return {failed:true,message:'No more posts in that direction.'};
            select({id:ready[index].id,index});
            return {message:'Post '+(index+1)+' of '+ready.length,verified:():boolean=>stepper.current?.dataset.post===ready[index].id};
        }
    },ready.length>0);
    if (!ready.length) return notice;
    return (
        <section ref={stepper} data-post={delivery.id} className="space-y-2">
            {notice}
            <div className="flex items-center gap-2 text-xs text-text-secondary">
                <span className="min-w-0 flex-1 truncate">{ready.length > 1 ? `${at + 1} of ${ready.length} · ` : ''}{delivery.itemTitle}</span>
                {ready.length > 1 ? <>
                    <button type="button" className="ui-button" disabled={at === 0} onClick={() => select({ id: ready[at - 1].id, index: at - 1 })} aria-label="Previous waiting post">Previous</button>
                    <button type="button" className="ui-button" disabled={at === ready.length - 1} onClick={() => select({ id: ready[at + 1].id, index: at + 1 })} aria-label="Next waiting post">Next</button>
                </> : null}
            </div>
            <ReadyPostCard key={delivery.id} jobId={job.id} delivery={delivery} subreddit={job.companySubreddit ?? null} formUrl={job.publishing?.admin?.formUrl ?? null} onChange={onChange} />
        </section>
    );
}
