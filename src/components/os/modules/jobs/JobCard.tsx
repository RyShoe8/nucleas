'use client';
import { useEffect, useRef, useState } from 'react';
import WorkPanel from './WorkPanel';
import { jobIsBusy, type JobView } from './JobPrimitives';
import { fetchJob } from './jobApi';
import { visibleInterval } from '@/lib/os/visibleInterval';
export * from './JobPrimitives';

/** Compatibility entry point: every existing surface gets the same review experience. */
export default function JobCard({ job: initial, focusRunId, onChange, compact, onOpenJobs }: {
    job: JobView; focusRunId?: string; onChange?: (job: JobView) => void;
    compact?: boolean; onOpenJobs?: () => void; readyShownAbove?: boolean; headerShownAbove?: boolean;
}) {
    const [job, setJob] = useState(initial);
    const [historyRunId, setHistoryRunId] = useState(focusRunId);
    const [previous, setPrevious] = useState(initial);
    if (previous !== initial) { setPrevious(initial); setJob(initial); }
    const version = useRef(0);
    const busy = jobIsBusy(job);
    useEffect(() => {
        if (!busy) return;
        let active = true;
        const stop = visibleInterval(async () => { const before = version.current; const next = await fetchJob(job.id, historyRunId); if (active && next && before === version.current) setJob(next); }, 4000);
        return () => { active = false; stop(); };
    }, [job.id, busy, historyRunId]);
    if (compact && onOpenJobs) return <div className="space-y-2"><strong>{job.design?.title ?? 'Proposed work'}</strong><p className="text-sm text-text-secondary">{job.companyName}</p><button className="ui-button-primary" onClick={onOpenJobs}>Review work</button></div>;
    return <WorkPanel job={job} onFocusRun={setHistoryRunId} focus={focusRunId ? { kind: 'run', id: focusRunId } : undefined} onChange={next => { version.current += 1; setJob(next); onChange?.(next); window.dispatchEvent(new Event('nucleas:jobs-changed')); }} />;
}
