'use client';
import { useWindowManager } from '@/hooks/os/useWindowManager';
import { stateLine } from '@/lib/work/presentation';
import { workHeading } from './JobPrimitives';
import { queueFor } from './workQueue';
import type { JobView } from '@/lib/jobs/jobs';

/** Opens a job in the one job window, whichever list it was in. */
export function useOpenJob() {
    const wm = useWindowManager();
    return (job: JobView, target?: { kind: string; id?: string }) => wm.open('job', { payload: {
        jobId: job.id, jobTitle: workHeading(job), companyId: job.companyId, companyName: job.companyName,
        ...(target?.id && ['run', 'opportunity', 'delivery'].includes(target.kind) ? { [`${target.kind}Id`]: target.id } : {}),
    } });
}

/** A job in a list: its name, where it stands and one way in. */
export default function JobRow({ job }: { job: JobView }) {
    const open = useOpenJob();
    return <div className="flex flex-wrap items-center gap-3 rounded-lg border border-border p-3">
        <div className="min-w-0 flex-1 basis-48"><strong className="block break-words text-sm">{workHeading(job)}</strong>
            <p className="text-xs text-text-secondary">{stateLine(job, { asks: queueFor(job).map(item => item.label) })}</p></div>
        <button type="button" className="ui-button" onClick={() => open(job)}>Open</button>
    </div>;
}
