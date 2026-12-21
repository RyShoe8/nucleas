'use client';
import type { ModuleRenderContext } from '@/lib/os/types';
import { jobTarget } from '@/lib/os/workspaceRoutes';
import WorkDetail from './workspace/WorkDetail';

/** The one place a job opens, on the website and in the desktop app, whichever screen it was opened from. */
export default function JobModule({ payload }: Partial<ModuleRenderContext>) {
    const target = jobTarget('job', payload)?.payload;
    if (!target) return <p role="status" className="p-4 text-sm text-text-secondary">Choose a job to open.</p>;
    const { jobId, runId, deliveryId, opportunityId } = target;
    return <div className="h-full min-h-0 overflow-y-auto"><div className="mx-auto max-w-5xl">
        <WorkDetail key={[jobId, runId, deliveryId, opportunityId].join(':')} jobId={jobId} runId={runId} deliveryId={deliveryId} opportunityId={opportunityId} />
    </div></div>;
}
