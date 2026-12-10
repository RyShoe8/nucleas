/**
 * When an auto-confirmed pull request may merge. Pure, so the rules are tested
 * without GitHub.
 *
 * Merge only when GitHub says the pull request is clean, every check and status
 * has finished green, at least one exists, and the pull request has been open
 * long enough for CI to register its checks. Anything red, a conflict or a
 * closed pull request goes back to a person.
 */
export interface CheckState { name: string; done: boolean; ok: boolean }

export type MergeDecision =
  | { action: 'merge' }
  | { action: 'wait'; reason: string }
  | { action: 'hand_back'; reason: string }
  | { action: 'already_merged' };

/** CI often takes a minute or two to register checks on a new head. */
export const MIN_OPEN_MS = 5 * 60_000;
/** With no checks at all after this long, a person decides. */
export const NO_CHECKS_GIVE_UP_MS = 60 * 60_000;

export function decideMerge(input: { merged: boolean; state: string; mergeableState?: string | null; openedAt: Date; checks: CheckState[]; now: Date }): MergeDecision {
  if (input.merged) return { action: 'already_merged' };
  if (input.state !== 'open') return { action: 'hand_back', reason: 'The pull request was closed.' };
  const failed = input.checks.filter((c) => c.done && !c.ok);
  if (failed.length) return { action: 'hand_back', reason: `Checks failed: ${failed.map((c) => c.name).slice(0, 5).join(', ')}` };
  if (input.mergeableState === 'dirty') return { action: 'hand_back', reason: 'The pull request has conflicts.' };
  const age = input.now.getTime() - input.openedAt.getTime();
  if (age < MIN_OPEN_MS) return { action: 'wait', reason: 'Waiting for checks to register.' };
  if (!input.checks.length) {
    return age > NO_CHECKS_GIVE_UP_MS ? { action: 'hand_back', reason: 'No checks ran; a person needs to confirm.' } : { action: 'wait', reason: 'No checks yet.' };
  }
  if (input.checks.some((c) => !c.done)) return { action: 'wait', reason: 'Checks still running.' };
  if (input.mergeableState === 'blocked' && age > NO_CHECKS_GIVE_UP_MS) return { action: 'hand_back', reason: 'Branch protection still blocks the merge (a review may be required).' };
  if (input.mergeableState !== 'clean') return { action: 'wait', reason: `GitHub reports ${input.mergeableState ?? 'unknown'}.` };
  return { action: 'merge' };
}
