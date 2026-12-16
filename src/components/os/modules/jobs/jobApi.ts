import type { JobView } from './JobPrimitives';

export async function readDelivery(jobId: string, deliveryId: string): Promise<JobView | null> {
    try {
        const response = await fetch(`/api/os/jobs/${jobId}?deliveryId=${encodeURIComponent(deliveryId)}`, {
            cache: 'no-store', signal: AbortSignal.timeout(8000),
        });
        return response.ok ? (await response.json()).job ?? null : null;
    } catch { return null; }
}

/** A lost receipt is ambiguous. Read the same delivery once, never replay the write. */
export async function confirmPosted(jobId: string, deliveryId: string, postedUrl: string, checking: () => void): Promise<{job?: JobView; error?: string}> {
    let message = 'Could not confirm the save. Refresh this job to check its history before trying again.';
    try {
        const response = await fetch(`/api/os/jobs/${jobId}`, {
            method: 'POST', headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(12000),
            body: JSON.stringify({ action: 'mark_posted', deliveryId, postedUrl, receiptOnly: true }),
        });
        const data = await response.json();
        if (response.ok && data.postedId === deliveryId) return {};
        if (response.ok && data.job?.id === jobId) return { job: data.job };
        if (data.error) message = data.error;
        if (response.status >= 400 && response.status < 500 && response.status !== 409) return { error: message };
    } catch { /* The server may have already committed the change. */ }
    checking();
    const job = await readDelivery(jobId, deliveryId);
    return job?.publishing?.recent?.some(post => post.id === deliveryId && post.status === 'posted')
        ? { job } : { error: message };
}

/**
 * The one way the job screens talk to the server. Network failures come back as an error message
 * instead of an unhandled rejection, so every caller can show it.
 */
export async function postJobAction(jobId: string, body: Record<string, unknown>): Promise<{ job?: JobView; runId?: string; error?: string }> {
    try {
        const res = await fetch(`/api/os/jobs/${jobId}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
        const data = (await res.json().catch(() => ({}))) as { job?: JobView; runId?: string; error?: string };
        return res.ok ? data : { error: data.error ?? `Failed (${res.status})` };
    } catch {
        return { error: 'Could not reach Nucleas. Check your connection and try again.' };
    }
}

/** The job as the server has it now, or null when it could not be loaded. */
export async function fetchJob(jobId: string, focusRunId?: string): Promise<JobView | null> {
    try {
        const res = await fetch(`/api/os/jobs/${jobId}${focusRunId ? `?runId=${encodeURIComponent(focusRunId)}` : ''}`, { cache: 'no-store' });
        if (!res.ok) return null;
        const body = (await res.json().catch(() => ({}))) as { job?: JobView };
        return body.job ?? null;
    } catch {
        return null;
    }
}
