'use client';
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
            onChange({ ...job, attentionDismissed: !job.attentionDismissed });
        } catch (e) { setError(e instanceof Error ? e.message : 'Could not update your attention list.'); }
        finally { setBusy(false); }
    };
    return <div className="flex flex-col items-start gap-1">
        <button type="button" className="ui-button" disabled={busy} onClick={() => void act()}
            title="Only clears your attention list. Results, approvals and the schedule stay unchanged.">
            {busy ? 'Saving…' : job.attentionDismissed ? 'Show in Needs me' : 'Dismiss until next run'}
        </button>
        {job.attentionDismissed && <span role="status" className="text-xs text-text-secondary">Dismissed for you. Work stays available here.</span>}
        {error && <p role="alert" className="max-w-sm text-sm text-red-300">{error}</p>}
    </div>;
}
