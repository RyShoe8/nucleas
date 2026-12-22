import { afterEach, describe, expect, it, vi } from 'vitest';
import { linkSubmissionSupport } from './linkSubmissionSupport';

const connectWorker = () => { vi.stubEnv('NUCLEAS_BROWSER_WORKER_URL', 'https://worker.example.org'); vi.stubEnv('NUCLEAS_BROWSER_WORKER_SECRET', 'x'.repeat(24)); };
afterEach(() => vi.unstubAllEnvs());
describe('listing worker capability check', () => {
    it.each([true, false])('recognizes a worker with listing support: %s', async available => {
        connectWorker();
        const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ ok: true, features: available ? ['public_listing_submission','model_guided_forms','job_submission_contact','directory_accounts'] : ['public_listing_submission','model_guided_forms'] }));
        expect(await linkSubmissionSupport(fetcher)).toMatchObject({ available, ...(!available ? { reason: 'update_required' } : {}) });
        expect(fetcher).toHaveBeenCalledWith(new URL('https://worker.example.org/health'), expect.objectContaining({ method: 'GET', redirect: 'error' }));
    });
    it('makes no request without configuration and handles outages without claiming availability', async () => {
        const fetcher = vi.fn<typeof fetch>().mockRejectedValue(Error('offline'));
        vi.stubEnv('NUCLEAS_BROWSER_WORKER_URL', '');
        expect(await linkSubmissionSupport(fetcher)).toMatchObject({ available: false, reason: 'not_configured' });
        expect(fetcher).not.toHaveBeenCalled();
        connectWorker();
        expect(await linkSubmissionSupport(fetcher)).toMatchObject({ available: false, reason: 'unreachable' });
    });
});
