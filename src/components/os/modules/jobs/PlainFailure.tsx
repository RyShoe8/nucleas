'use client';
import { useEffect, useState } from 'react';

/**
 * Why a listing or post stopped, in plain English. The explanation is written once per problem on the server;
 * until it arrives (or if no model is available) the system's own wording shows, and it stays one click away.
 */
export default function PlainFailure({ jobId, opportunityId, deliveryId, raw }: { jobId: string; opportunityId?: string; deliveryId?: string; raw: string }) {
    const key = `${opportunityId ?? ''}:${deliveryId ?? ''}:${raw}`;
    const [got, setGot] = useState<{ key: string; text: string | null } | null>(null);
    useEffect(() => {
        const controller = new AbortController();
        void fetch(`/api/os/jobs/${jobId}/explain`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ opportunityId, deliveryId }), signal: controller.signal })
            .then(r => r.ok ? r.json() : { text: null }).then((b: { text?: string | null }) => setGot({ key, text: b.text ?? null }))
            .catch(() => { if (!controller.signal.aborted) setGot({ key, text: null }); });
        return () => controller.abort();
    }, [jobId, opportunityId, deliveryId, key]);
    const text = got?.key === key ? got.text : null;
    if (text) return <div className="space-y-1 rounded border border-amber-400/40 bg-amber-400/5 p-3 text-sm">
        <p className="whitespace-pre-wrap">{text}</p>
        <details className="text-xs text-text-secondary"><summary className="cursor-pointer">What the system recorded</summary><p className="mt-1 whitespace-pre-wrap break-words">{raw}</p></details>
    </div>;
    return <div className="space-y-1 rounded border border-amber-400/40 bg-amber-400/5 p-3 text-sm">
        <p className="whitespace-pre-wrap break-words">{raw}</p>
        {got?.key !== key && <p role="status" className="text-xs text-text-secondary">Putting this in plain English…</p>}
    </div>;
}
