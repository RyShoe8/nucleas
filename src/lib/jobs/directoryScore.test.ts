import { describe, expect, it } from 'vitest';
import { DOMAIN_PACING_MS, directoryScore, directoryWaitUntil, isChallengeStop, nextRecheckAt, retireReason, EMPTY_DIRECTORY_STATS } from './directoryScore';

const day = 86_400_000;
describe('directory scoring', () => {
    it('detects CAPTCHA and bot walls but not ordinary form stops', () => {
        expect(isChallengeStop({ message: 'Stopped at step 1.', stop: { reasons: ['The form has a reCAPTCHA.'] } })).toBe(true);
        expect(isChallengeStop({ message: 'Cloudflare challenge: verify you are human' })).toBe(true);
        expect(isChallengeStop({ message: 'Stopped at step 2.', stop: { reasons: ['A required file upload is not supported.'] } })).toBe(false);
    });
    it('retires hard walls, repeated declines and low relevance, but keeps directories that approved', () => {
        expect(retireReason({ ...EMPTY_DIRECTORY_STATS, attempts: 3, humanNeeded: 3 })).toMatch(/Hard wall/);
        expect(retireReason({ ...EMPTY_DIRECTORY_STATS, attempts: 3, humanNeeded: 3, approved: 1 })).toBeNull();
        expect(retireReason({ ...EMPTY_DIRECTORY_STATS, attempts: 2, humanNeeded: 2 })).toBeNull();
        expect(retireReason({ ...EMPTY_DIRECTORY_STATS, submitted: 2, declined: 2 })).toMatch(/Declined/);
        expect(retireReason({ ...EMPTY_DIRECTORY_STATS, attempts: 1, failed: 1 })).toBeNull();
        expect(retireReason({ ...EMPTY_DIRECTORY_STATS, attempts: 2, failed: 2 })).toMatch(/moved on/);
        expect(retireReason({ ...EMPTY_DIRECTORY_STATS, attempts: 3, failed: 2, submitted: 1 })).toBeNull();
        expect(retireReason(EMPTY_DIRECTORY_STATS, 40)).toMatch(/Low relevance/);
    });
    it('scores approving, relevant, bot-friendly directories higher', () => {
        const good = directoryScore({ ...EMPTY_DIRECTORY_STATS, attempts: 2, submitted: 2, approved: 2 }, 90);
        const wall = directoryScore({ ...EMPTY_DIRECTORY_STATS, attempts: 2, humanNeeded: 2 }, 90);
        expect(good).toBeGreaterThan(wall);
    });
    it('paces a domain and honours the 30-day challenge skip', () => {
        const now = new Date('2026-12-08T12:00:00Z');
        expect(directoryWaitUntil({ lastAttemptAt: new Date(now.getTime() - 60_000) }, now)?.getTime()).toBe(now.getTime() - 60_000 + DOMAIN_PACING_MS);
        expect(directoryWaitUntil({ lastAttemptAt: new Date(now.getTime() - DOMAIN_PACING_MS - 1) }, now)).toBeNull();
        expect(directoryWaitUntil({ skipUntil: new Date(now.getTime() + 20 * day) }, now)?.getTime()).toBe(now.getTime() + 20 * day);
    });
    it('re-checks 7 and 30 days after submission, then monthly', () => {
        const submitted = new Date('2026-12-01T00:00:00Z');
        expect(nextRecheckAt(submitted, new Date(submitted.getTime() + day)).getTime()).toBe(submitted.getTime() + 7 * day);
        expect(nextRecheckAt(submitted, new Date(submitted.getTime() + 8 * day)).getTime()).toBe(submitted.getTime() + 30 * day);
        expect(nextRecheckAt(submitted, new Date(submitted.getTime() + 31 * day)).getTime()).toBe(submitted.getTime() + 61 * day);
    });
});
