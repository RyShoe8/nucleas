'use client';
import ErrorMessage from '@/components/os/errors/ErrorMessage';
import { useEffect, useState } from 'react';
import { useWindowManager } from '@/hooks/os/useWindowManager';
import type { TeamRole } from '@/lib/companies/teamRoles';
import { visibleInterval } from '@/lib/os/visibleInterval';
import BuildCard, { type BuildView } from './building/BuildCard';
import WorkDetail from './workspace/WorkDetail';
import CompanyPeople from './workspace/CompanyPeople';

// Older notifications use a team link for both builds and jobs. Keep those links,
// but show the same focused result as Work rather than a second team dashboard.
export default function CompanyTeamPanel(props: { companyId: string; companyName: string; focusJobId?: string; focusRunId?: string; focusDeliveryId?: string; focusOpportunityId?: string; initialRole?: TeamRole }) {
    return props.focusJobId ? <FocusedWork key={props.companyId + props.focusJobId} {...props} id={props.focusJobId} /> : <CompanyPeople companyId={props.companyId} companyName={props.companyName} />;
}
function FocusedWork({ companyId, companyName, id, focusRunId, focusDeliveryId, focusOpportunityId }: { companyId: string; companyName: string; id: string; focusRunId?: string; focusDeliveryId?: string; focusOpportunityId?: string }) {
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
