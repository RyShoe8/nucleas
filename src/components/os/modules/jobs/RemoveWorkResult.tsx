'use client';
import ErrorMessage from '@/components/os/errors/ErrorMessage';
import { useState } from 'react';
import { postJobAction } from './jobApi';
import type { JobView } from './JobPrimitives';

/** Remove a handled/deferred card, retaining its audit and duplicate-prevention records. */
export default function RemoveWorkResult({ jobId, id, kind, label, onChange }: {
    jobId: string; id: string; kind: 'post' | 'opportunity'; label: string; onChange: (job: JobView) => void;
}) {
    const [busy, setBusy] = useState(false), [error, setError] = useState('');
    const remove = async () => {
        setBusy(true); setError('');
        try {
            const result = await postJobAction(jobId, { action: `remove_${kind}`, [kind === 'post' ? 'deliveryId' : 'opportunityId']: id });
            if (result.error || !result.job) throw Error(result.error ?? 'Could not remove this result.');
            onChange(result.job);
            window.dispatchEvent(new Event('nucleas:jobs-changed'));
        } catch (problem) { setError(problem instanceof Error ? problem.message : 'Could not remove this result.'); }
        finally { setBusy(false); }
    };
    return <span className="inline-flex max-w-full flex-wrap items-center gap-2">
        <button type="button" className="ui-button" aria-label={`Remove ${label} from work history`} title="Remove from work lists. The decision and duplicate-prevention history are retained." disabled={busy} onClick={() => void remove()}>{busy ? 'Removing…' : 'Remove'}</button>
        {error && <ErrorMessage className="break-words text-xs text-red-400">{error}</ErrorMessage>}
    </span>;
}
