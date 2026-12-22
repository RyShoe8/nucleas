'use client';
import ErrorMessage from '@/components/os/errors/ErrorMessage';
import { useEffect, useState } from 'react';
import { useWindowManager } from '@/hooks/os/useWindowManager';
import { visibleInterval } from '@/lib/os/visibleInterval';
import BuildCard from './BuildCard';
import WorkDetail from '../workspace/WorkDetail';
import type { BuildView } from '@/lib/building/builds';

/** A code change, by id. Older notifications used the same kind of link for jobs, so an id that is not a code change opens as a job. */
export default function BuildOrJob({ companyId, companyName, id, focusRunId, focusDeliveryId, focusOpportunityId }: { companyId: string; companyName: string; id: string; focusRunId?: string; focusDeliveryId?: string; focusOpportunityId?: string }) {
    const wm = useWindowManager();
    const [build, setBuild] = useState<BuildView | null>(), [error, setError] = useState(''), [revision, setRevision] = useState(0);
    const running = build && ['planning', 'queued', 'building'].includes(build.status);
    useEffect(() => {
        const controller = new AbortController();
        const load = async () => {
            try {
                const response = await fetch(`/api/os/companies/${companyId}/team`, { signal: controller.signal });
                const body = await response.json();
                if (!response.ok) throw Error(body.error ?? 'Could not load this work.');
                if (!controller.signal.aborted) { setBuild(body.builds.find((b: BuildView) => b.id === id) ?? null); setError(''); }
            } catch (e) { if (!controller.signal.aborted) setError((e as Error).message); }
        };
        void load();
        const stop = running ? visibleInterval(() => void load(), 4000) : () => {};
        return () => { controller.abort(); stop(); };
    }, [companyId, id, running, revision]);
    return <section className="space-y-4">
        <button className="ui-button" onClick={() => wm.open('company', { payload: { companyId, companyName, section: 'people' } })}>← Team</button>
        {error && <ErrorMessage>{error} <button className="underline" onClick={() => setRevision(n => n + 1)}>Retry</button></ErrorMessage>}
        {build === undefined ? !error && <p>Loading work…</p> : build ? <BuildCard build={build} onChange={() => setRevision(n => n + 1)} /> : <WorkDetail jobId={id} runId={focusRunId} deliveryId={focusDeliveryId} opportunityId={focusOpportunityId} />}
    </section>;
}
