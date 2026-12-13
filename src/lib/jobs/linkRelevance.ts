export const INVALID_RELEVANCE_SCORE = 'Relevance score must be a number from 0 to 100.';
const AUTO_RELEVANCE = 75;

/** A verified directory can go to a reviewer even with a weak audience fit. */
export function linkRelevance(values: Record<string, unknown>) {
    const raw = values.relevance_score;
    const score = typeof raw === 'number' || (typeof raw === 'string' && raw.trim()) ? Number(raw) : NaN;
    const isDirectory = /\bdirector(?:y|ies)\b/i.test(String(values.opportunity_type ?? ''));
    const valid = Number.isFinite(score) && score >= 0 && score <= 100;
    return {
        score: valid ? score : null,
        needsDirectoryReview: valid && isDirectory && score < AUTO_RELEVANCE,
        problem: !valid ? INVALID_RELEVANCE_SCORE
            : !isDirectory && score < AUTO_RELEVANCE ? 'Direct audience/topic relevance must score at least 75/100.' : null,
    };
}
