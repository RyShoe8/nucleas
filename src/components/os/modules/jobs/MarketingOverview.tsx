'use client';
import ErrorMessage from '@/components/os/errors/ErrorMessage';
import { useRef, useState } from 'react';
import { useOsAuth } from '@/hooks/os/useOsAuth';
import MarketingPlanEditor from './MarketingPlanEditor';
import type { JobView } from '@/lib/jobs/jobs';

/** Both Library and the publishing workspace use the same canonical generation flow. */
export function useMarketingGeneration(companyId: string, companyName: string, onWork: (job: JobView) => void, /** The approval given with the request, so the plan starts at once. */ given: { approve?: 'review'; draftTurnId?: string } = {}) {
    const [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null);
    const pending = useRef(false);
    const generate = async () => {
        if (pending.current) return;
        pending.current = true; setBusy(true); setError(null);
        const findOpen = async () => {
            const response = await fetch(`/api/os/jobs?companyId=${encodeURIComponent(companyId)}`, { cache: 'no-store' });
            const body = await response.json() as { jobs?: JobView[]; error?: string };
            if (!response.ok) throw Error(body.error ?? 'Could not check existing work.');
            return body.jobs?.find(job => job.design?.skill === 'marketing_plan' && !['done', 'archived', 'rejected'].includes(job.status));
        };
        try {
            const existing = await findOpen();
            if (existing) { onWork(existing); return; }
            const response = await fetch('/api/os/jobs', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ companyId, template: 'marketing_plan', config: { companyName }, ...given }) });
            const body = await response.json().catch(() => ({})) as { job?: JobView; error?: string };
            // Another window may have started it while we were checking.
            if (response.status === 409) { const started = await findOpen(); if (started) { onWork(started); return; } }
            if (!response.ok || !body.job) throw Error(body.error ?? `Could not start generation (${response.status}).`);
            window.dispatchEvent(new Event('nucleas:jobs-changed'));
            onWork(body.job);
        } catch (err) { setError(err instanceof Error ? err.message : 'Could not start generation. Try again.'); }
        finally { pending.current = false; setBusy(false); }
    };
    return { busy, error, generate };
}

export default function MarketingOverview({ companyId, busy, error, onGenerate, canManage: allowed }: { companyId: string; busy: boolean; error: string | null; onGenerate: () => void; canManage?: boolean }) {
    const auth = useOsAuth();
    const canManage = allowed ?? (auth.isAdmin || auth.isManagerOrAdmin);
    return <section className="space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
            <div><h3 className="font-semibold">Marketing overview</h3><p className="mt-1 text-sm text-text-secondary">Generate or update the strategy once, then review it in Work. Your saved plan stays here.</p></div>
            {canManage && <button type="button" className="ui-button-primary" disabled={busy} onClick={onGenerate}>{busy ? 'Opening work…' : 'Generate overview'}</button>}
        </div>
        {error && <ErrorMessage className="text-sm text-red-400">{error}</ErrorMessage>}
        <MarketingPlanEditor companyId={companyId} />
    </section>;
}
