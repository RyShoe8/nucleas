'use client';
import { useEffect } from 'react';

// Serialize lifecycle changes within a window, including React Activity/Strict Mode cleanup.
let pending: Promise<unknown> = Promise.resolve();
export function startReviewPresence(jobId: string, doc = document, send: typeof fetch = fetch) {
    const sessionId = crypto.randomUUID();
    let stopped = false, superseded = false;
    const request = (action: 'begin' | 'heartbeat' | 'end') => {
        pending = pending.catch(() => undefined).then(async () => {
            if (action === 'heartbeat' && (stopped || superseded || doc.hidden)) return;
            try {
                const response = await send('/api/os/office/collaboration', { method: 'POST', headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ action, sessionId, jobId }), keepalive: action === 'end', signal: AbortSignal.timeout(8000) });
                if (!response.ok) return;
                const result = await response.json();
                if (action !== 'end') superseded = !result.active;
                if (action !== 'heartbeat') window.dispatchEvent(new Event('nucleas:office-presence'));
            } catch { /* Presence must never block reviewing work; the server lease expires. */ }
        });
    };
    if (!doc.hidden) request('begin');
    const timer = setInterval(() => { if (!doc.hidden && !superseded) request('heartbeat'); }, 30_000);
    const visibility = () => { if (doc.hidden) request('end'); else { superseded = false; request('begin'); } };
    doc.addEventListener('visibilitychange', visibility);
    return () => { stopped = true; clearInterval(timer); doc.removeEventListener('visibilitychange', visibility); request('end'); };
}

export function useReviewPresence(jobId: string, enabled: boolean) {
    useEffect(() => { if (enabled) return startReviewPresence(jobId); }, [jobId, enabled]);
}
