'use client';
import ErrorMessage from '@/components/os/errors/ErrorMessage';
import { useState } from 'react';
import type { JobView } from './JobPrimitives';
import { queueFor } from './workQueue';
import { workState } from '@/lib/work/presentation';

export default function DismissAttention({ job, onChange }: { job: JobView; onChange: (job: JobView) => void }) {
    const [busy, setBusy] = useState(false), [error, setError] = useState('');
    if (!job.attentionRunToken || ['archived', 'rejected'].includes(job.status)) return null;
    if (!job.attentionDismissed && !queueFor(job).length && workState(job).tone !== 'attention') return null;
    const act = async () => {
        setBusy(true); setError('');
        try {
            const response = await fetch(`/api/os/jobs/${job.id}/attention`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ action: job.attentionDismissed ? 'restore' : 'dismiss', runToken: job.attentionRunToken }) });
            const body = await response.json();
            if (!response.ok) throw Error(body.error ?? 'Could not update your attention list.');
            const change = { jobId: job.id, dismissed: !job.attentionDismissed };
            window.dispatchEvent(new CustomEvent('nucleas:attention-dismissed', { detail: change }));
            void window.nucleasDesktop?.attentionChanged?.(change).catch(() => {});
            onChange({ ...job, attentionDismissed: !job.attentionDismissed });
        } catch (e) { setError(e instanceof Error ? e.message : 'Could not update your attention list.'); }
        finally { setBusy(false); }
    };
    // No wrapper box: the button sits in the same row as the other work actions, and an error takes its own line.
    return <>
        <button type="button" className="text-xs text-text-secondary underline underline-offset-2 hover:text-text-primary disabled:opacity-50" disabled={busy} onClick={() => void act()}
            title={job.attentionDismissed ? 'Dismissed for you. Work stays available here.' : 'Only clears your attention list. Results, approvals and the schedule stay unchanged.'}>
            {busy ? 'Saving…' : job.attentionDismissed ? 'Show in Needs me' : 'Hide until next run'}
        </button>
        {error && <ErrorMessage className="basis-full text-sm text-red-300">{error}</ErrorMessage>}
    </>;
}
