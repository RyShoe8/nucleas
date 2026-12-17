'use client';
import { useState } from 'react';
import { useWindowManager } from '@/hooks/os/useWindowManager';
import type { ErrorTarget } from '@/lib/os/fixError';
import DeskChat from '../teams/DeskChat';
import teamStyles from '../teams/Teams.module.css';
import { postJobAction } from './jobApi';
import type { JobView } from './JobPrimitives';

/**
 * Where a person works out a problem: a conversation with the teammate who did the work, opened right on the work.
 * The teammate explains what went wrong in plain words; "Try again" and "Fix it for me" sit next to the chat.
 * (This replaces the old "Fix Error" button, which opened a separate assistant window.)
 */
export default function TalkItThrough({ jobId, runId, deliveryId, opportunityId, error, name, canRetry = false, onChange }: { jobId: string; name?: string; canRetry?: boolean; onChange?: (job: JobView) => void } & ErrorTarget) {
    const wm = useWindowManager();
    const [open, setOpen] = useState(false), [busy, setBusy] = useState(false), [note, setNote] = useState('');
    const who = name?.split(' ')[0] || 'your teammate';
    const repair = () => wm.open('assistant', { payload: { fixJobId: jobId, askId: crypto.randomUUID(), ...(runId ? { fixRunId: runId } : {}), ...(deliveryId ? { fixDeliveryId: deliveryId } : {}), ...(opportunityId ? { fixOpportunityId: opportunityId } : {}), ...(error ? { fixError: error.slice(0, 12000) } : {}) } });
    const retry = async () => {
        setBusy(true); setNote('');
        const res = await postJobAction(jobId, { action: 'run_now' });
        setBusy(false);
        if (res.error || !res.job) return setNote(res.error ?? 'Could not start a new run.');
        setNote('A new run started. Its progress shows on this page.');
        window.dispatchEvent(new Event('nucleas:jobs-changed'));
        onChange?.(res.job);
    };
    const retryable = canRetry && !deliveryId && !opportunityId;
    return <div className="w-full space-y-2">
        {!open && <button type="button" className="ui-button-primary" onClick={() => setOpen(true)}>Talk to {who} about it</button>}
        {open && <DeskChat name={name} compact focus={{ jobId, runId, deliveryId, opportunityId, error }}
            opener="What went wrong, and what should I do?" suggestions={['What should I do next?', 'Will the next run fix it?']}
            extra={<>
                {retryable && <button type="button" className={teamStyles.chip} disabled={busy} onClick={() => void retry()}>{busy ? 'Starting…' : 'Try again'}</button>}
                <button type="button" className={teamStyles.chip} onClick={repair}>Fix it for me</button>
            </>} />}
        {note && <p role="status" className="text-xs text-text-secondary">{note}</p>}
    </div>;
}
