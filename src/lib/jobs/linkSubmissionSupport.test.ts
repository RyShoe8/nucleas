import { afterEach, describe, expect, it, vi } from 'vitest';
const configured = vi.hoisted(() => vi.fn(() => true));
vi.mock('@/lib/ai/tools/browseRouter', () => ({ isBrowserWorkerConfigured: configured }));
import { linkSubmissionSupport } from './linkSubmissionSupport';

afterEach(() => { vi.unstubAllEnvs(); configured.mockReturnValue(true); });
describe('listing worker capability check', () => {
    it.each([true, false])('recognizes a worker with listing support: %s', async available => {
        vi.stubEnv('NUCLEAS_BROWSER_WORKER_URL', 'https://worker.example.org');
        const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ ok: true, features: available ? ['public_listing_submission','model_guided_forms','job_submission_contact','directory_accounts'] : ['public_listing_submission','model_guided_forms'] }));
        expect(await linkSubmissionSupport(fetcher)).toMatchObject({ available, ...(!available ? { reason: 'update_required' } : {}) });
        expect(fetcher).toHaveBeenCalledWith(new URL('https://worker.example.org/health'), expect.objectContaining({ method: 'GET', redirect: 'error' }));
    });
    it('makes no request without configuration and handles outages without claiming availability', async () => {
        const fetcher = vi.fn<typeof fetch>().mockRejectedValue(Error('offline'));
        configured.mockReturnValue(false);
        expect(await linkSubmissionSupport(fetcher)).toMatchObject({ available: false, reason: 'not_configured' });
        expect(fetcher).not.toHaveBeenCalled();
        configured.mockReturnValue(true);
        vi.stubEnv('NUCLEAS_BROWSER_WORKER_URL', 'https://worker.example.org');
        expect(await linkSubmissionSupport(fetcher)).toMatchObject({ available: false, reason: 'unreachable' });
    });
});
