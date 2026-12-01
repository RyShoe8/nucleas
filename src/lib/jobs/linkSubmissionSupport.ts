import 'server-only';
import { isBrowserWorkerConfigured } from '@/lib/ai/tools/browseRouter';
import { assertSafePublicHttpsUrl } from '@/lib/ai/tools/ssrf';

export interface LinkSubmissionSupport { available: boolean; reason?: 'not_configured' | 'update_required' | 'unreachable'; message: string }

/** Read-only capability check. An old worker must not turn a Submit click into an avoidable failed attempt. */
export async function linkSubmissionSupport(fetcher: typeof fetch = fetch): Promise<LinkSubmissionSupport> {
    if (!isBrowserWorkerConfigured()) return { available: false, reason: 'not_configured', message: 'Automatic submission is unavailable. Use Prepare to copy the entry and open the destination.' };
    try {
        const url = assertSafePublicHttpsUrl(`${process.env.NUCLEAS_BROWSER_WORKER_URL!.replace(/\/+$/, '')}/health`);
        const response = await fetcher(url, { method: 'GET', redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(5000) });
        if (!response.ok) { await response.body?.cancel(); throw Error('Worker unavailable'); }
        const health = await response.json() as { ok?: boolean; features?: unknown };
        if (health.ok !== true) throw Error('Worker unhealthy');
        const features = Array.isArray(health.features) ? health.features : [];
        return ['public_listing_submission', 'model_guided_forms', 'job_submission_contact', 'directory_accounts'].every(feature => features.includes(feature))
            ? { available: true, message: 'Nucleas interprets the form through the AI engine, fills verified details and checks each step. Anything needing you stays with the same prepared entry.' }
            : { available: false, reason: 'update_required', message: 'Automatic submission needs a worker update. You can prepare and submit this entry manually here.' };
    } catch { return { available: false, reason: 'unreachable', message: 'Automatic submission is temporarily unavailable. You can still prepare this entry and submit manually.' }; }
}
