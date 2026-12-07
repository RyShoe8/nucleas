import type { Types } from 'mongoose';
import type { AvailableModel } from '@/lib/ai/engine/catalog';
import { JobRun } from '@/lib/models/Job';
export const LINK_WORK_CALLS = 2;
/** Extra free searches a run gets after a candidate is ruled out, so one bad lead does not end it. */
export const LINK_FRESH_SEARCHES = 2;
/** Distinct candidates one run may rule out before it reports what it rejected. */
export const LINK_MAX_CANDIDATES = 4;
export const LINK_REVIEW_TOKENS = 600;
export const LINK_PAID_REVIEW_MICROS = 20000;
/** Conservative plain-text token bound; unknown prices never qualify for paid review. */
export function affordableLinkReview(model: Pick<AvailableModel, 'free' | 'blendedPricePer1M'>, prompt: string, remainingMicros = LINK_PAID_REVIEW_MICROS): boolean {
  if (model.free) return true;
  if (model.blendedPricePer1M === null || !Number.isFinite(model.blendedPricePer1M) || model.blendedPricePer1M < 0) return false;
  const inputTokens = Buffer.byteLength(prompt, 'utf8') + 2048;
  return (inputTokens + LINK_REVIEW_TOKENS) * 4 * model.blendedPricePer1M <= remainingMicros;
}

/** After this many scheduled runs in a row pay for retries and still fail, scheduled runs stop paying. */
export const PAID_LINK_FAILURE_LIMIT = 3;

/**
 * True when a scheduled run should skip the paid retry because the job's last runs that did any
 * work (succeeded, or spent money) all paid and failed anyway. Runs that failed before spending,
 * such as a missing plan, are ignored. A person's Run now always allows the paid retry, and one
 * run that does not fail resets it.
 */
export async function repeatedPaidLinkFailures(jobId: Types.ObjectId, runId: Types.ObjectId, trigger?: string): Promise<boolean> {
  if (trigger !== 'scheduled') return false;
  const recent = await JobRun.find({ jobId, _id: { $ne: runId }, dryRun: { $ne: true }, status: { $ne: 'running' }, $or: [{ status: { $ne: 'failed' } }, { costMicros: { $gt: 0 } }] })
    .sort({ createdAt: -1 }).limit(PAID_LINK_FAILURE_LIMIT).select('status costMicros').lean();
  return recent.length === PAID_LINK_FAILURE_LIMIT && recent.every(row => row.status === 'failed');
}
