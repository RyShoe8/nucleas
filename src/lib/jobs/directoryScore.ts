/** Per-directory scoring, pacing and retirement rules. Pure so the rules are easy to test and change. */

export type DirectoryStats = {
    attempts: number;
    humanNeeded: number;
    submitted: number;
    approved: number;
    declined: number;
    /** Attempts the directory itself stopped, with nothing sent and nobody able to carry on. */
    failed: number;
};

/** Failed attempts before Nucleas leaves a directory and uses another. */
export const DIRECTORY_ATTEMPT_LIMIT = 2;

export const EMPTY_DIRECTORY_STATS: DirectoryStats = { attempts: 0, humanNeeded: 0, submitted: 0, approved: 0, declined: 0, failed: 0 };
/** Do not send the bot to the same directory host more often than this, across the organization. */
export const DOMAIN_PACING_MS = 15 * 60_000;
/** After a CAPTCHA or bot challenge, the bot leaves the directory alone this long. People can still finish it. */
export const CHALLENGE_SKIP_MS = 30 * 86_400_000;
/** Below this research relevance (0–100) a directory is not worth a person's time. */
export const MIN_RELEVANCE = 60;

export function directoryDomain(url: string): string {
    try { return new URL(url).hostname.replace(/^www\./, '').toLowerCase(); } catch { return ''; }
}

/** A CAPTCHA or bot wall, as opposed to an ordinary form problem. */
export function isChallengeStop(receipt: { message?: string; stop?: { reasons?: string[] } } | undefined | null): boolean {
    if (!receipt) return false;
    const text = [receipt.message ?? '', ...(receipt.stop?.reasons ?? [])].join(' ');
    return /captcha|recaptcha|hcaptcha|turnstile|bot challenge|verify (?:you are|you're) human|are you a robot|cloudflare challenge/i.test(text);
}

/** Fraction of attempts that needed a person, approval rate of submissions, and the research relevance. */
export function directoryRates(stats: DirectoryStats) {
    return {
        humanRate: stats.attempts ? stats.humanNeeded / stats.attempts : 0,
        approvalRate: stats.submitted ? stats.approved / stats.submitted : null,
    };
}

/** 0–100. Higher means more worth the bot's (and a person's) time. Unknown values count as neutral. */
export function directoryScore(stats: DirectoryStats, relevance?: number | null): number {
    const { humanRate, approvalRate } = directoryRates(stats);
    const fit = typeof relevance === 'number' && Number.isFinite(relevance) ? Math.max(0, Math.min(100, relevance)) : 75;
    const approval = approvalRate === null ? 0.5 : approvalRate;
    return Math.round(fit * 0.5 + approval * 35 + (1 - humanRate) * 15);
}

/** Why a directory should be retired, or null to keep it. Retired directories leave the bot's queue and research. */
export function retireReason(stats: DirectoryStats, relevance?: number | null): string | null {
    if (typeof relevance === 'number' && relevance < MIN_RELEVANCE) return `Low relevance (${Math.round(relevance)}/100).`;
    if (stats.approved > 0) return null;
    if (stats.humanNeeded >= 3 && stats.humanNeeded / Math.max(1, stats.attempts) >= 0.66) return `Hard wall: needed a person on ${stats.humanNeeded} of ${stats.attempts} attempts and never approved a listing.`;
    if (stats.declined >= 2) return `Declined ${stats.declined} submissions and never approved one.`;
    if (stats.failed >= DIRECTORY_ATTEMPT_LIMIT && !stats.submitted) return `${stats.failed} attempts could not complete the form, so Nucleas moved on to other directories.`;
    return null;
}

/** When the bot may next attempt this directory, or null if it may go now. */
export function directoryWaitUntil(row: { lastAttemptAt?: Date | null; skipUntil?: Date | null }, now = new Date()): Date | null {
    const times = [row.skipUntil?.getTime() ?? 0, (row.lastAttemptAt?.getTime() ?? 0) + DOMAIN_PACING_MS];
    const until = Math.max(...times);
    return until > now.getTime() ? new Date(until) : null;
}

/** Approval/indexing re-checks 7 and 30 days after a submission, then monthly. */
export function nextRecheckAt(submittedAt: Date | null | undefined, now = new Date()): Date {
    const day = 86_400_000;
    const base = submittedAt?.getTime() ?? now.getTime();
    for (const offset of [7 * day, 30 * day]) if (base + offset > now.getTime()) return new Date(base + offset);
    return new Date(now.getTime() + 30 * day);
}
