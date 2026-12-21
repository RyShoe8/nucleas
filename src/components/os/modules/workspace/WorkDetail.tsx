'use client';
import ErrorMessage from '@/components/os/errors/ErrorMessage';
import { useEffect, useRef, useState } from 'react';
import WorkPanel from '../jobs/WorkPanel';
import dynamic from 'next/dynamic';
import {executionRoute} from '@/lib/operator/routing';
import { jobIsBusy, workHeading } from '../jobs/JobPrimitives';
import { useVoiceWorkspace } from '../../voice/VoiceWorkspace';
import type { JobView } from '@/components/os/modules/workspace/workTypes';
import { markChanged } from '@/hooks/os/useRecentChanges';
import { visibleInterval } from '@/lib/os/visibleInterval';
const DesktopOperator=dynamic(()=>import('../DesktopOperator'),{ssr:false});
/** Shared result view; native IDs and historical review targets stay intact. */
export default function WorkDetail({ jobId, runId, deliveryId, opportunityId }: { jobId: string; runId?: string; deliveryId?: string; opportunityId?: string }) {
    const [job, setJob] = useState<JobView | null>(null);
    const [error, setError] = useState('');
    const [operatorOpen,setOperatorOpen]=useState(false);
    const [revision, setRevision] = useState(0);
    const [historyRunId, setHistoryRunId] = useState(runId);
    useVoiceWorkspace({ moduleId: 'work', companyId: job?.companyId, companyName: job?.companyName }, 25);
    const root = useRef<HTMLDivElement>(null);
    const mutation = useRef(0);
    const busyNow = job ? jobIsBusy(job) : false;
    useEffect(() => {
        const controller = new AbortController();
        const query = new URLSearchParams();
        if (historyRunId) query.set('runId', historyRunId);
        if (deliveryId) query.set('deliveryId', deliveryId);
        if (opportunityId) query.set('opportunityId', opportunityId);
        const load = async () => {
            const version = mutation.current;
            try {
                const response = await fetch(`/api/os/jobs/${jobId}?${query}`, { signal: controller.signal, cache: 'no-store' });
                const body = await response.json();
                if (!response.ok || !body.job) throw Error(body.error ?? 'This work could not be loaded.');
                if (!controller.signal.aborted && version === mutation.current) { setJob(body.job); setError(''); }
            } catch (e) { if (!controller.signal.aborted) setError(e instanceof Error ? e.message : 'Could not load work.'); }
        };
        void load(); const stop = visibleInterval(() => void load(), busyNow ? 4000 : 30_000);
        return () => { controller.abort(); stop(); };
    }, [jobId, historyRunId, deliveryId, opportunityId, busyNow, revision]);
    useEffect(() => {
        const selector = deliveryId ? `[data-delivery-id="${CSS.escape(deliveryId)}"]` : opportunityId ? `[data-opportunity-id="${CSS.escape(opportunityId)}"]` : null;
        if (selector && job) root.current?.querySelector(selector)?.scrollIntoView({ block: 'center' });
        // Focus a historical delivery once; refreshes must not move the reader.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [deliveryId, opportunityId, Boolean(job)]);
    // A desktop window is listed by its page title, and it opened knowing only the job's id.
    const heading = job ? workHeading(job) : '';
    useEffect(() => { if (heading && window.nucleasDesktop) document.title = heading; }, [heading]);
    return <div ref={root} data-voice-scope={[jobId,historyRunId,deliveryId,opportunityId].join('/')} data-voice-context={job?'Work · '+(job.teamRole||'team')+' · '+job.status:undefined} className="space-y-4 p-4">
        {error && <ErrorMessage className="text-red-400">{error}</ErrorMessage>}
        {job ? <WorkPanel key={job.id} job={job} onFocusRun={setHistoryRunId} focus={deliveryId ? { kind: 'delivery', id: deliveryId } : opportunityId ? { kind: 'opportunity', id: opportunityId } : runId ? { kind: 'run', id: runId } : undefined} onChange={next => { mutation.current += 1; setJob(old => old ? { ...next, runs: [...next.runs, ...old.runs.filter(r => !next.runs.some(n => n.id === r.id))] } : next); setRevision(n => n + 1); markChanged('job:' + jobId); window.dispatchEvent(new Event('nucleas:jobs-changed')); }} /> : !error && <p className="text-text-secondary">Loading work…</p>}
        {job?.id===jobId&&job.teamRole&&executionRoute({kind:'application',desktop:typeof window!=='undefined'&&!!window.nucleasDesktop?.operator})==='desktop'&&
            <details key={`operator:${job.id}`} className="rounded-xl border border-border p-3" onToggle={e=>setOperatorOpen(e.currentTarget.open)}>
                <summary className="cursor-pointer font-semibold">Use a desktop app for this work</summary>
                {operatorOpen&&<DesktopOperator work={job.id} key={[job.id,job.companyId,job.teamRole,job.assignedMemberId].join('/')} initialCompany={job.companyId} initialMember={job.assignedMemberId} initialRole={job.teamRole} initialGoal={workHeading(job).slice(0,500)}/>}
            </details>}
    </div>;
}
