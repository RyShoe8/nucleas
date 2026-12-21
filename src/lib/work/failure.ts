import { blockerGroup } from '@/lib/jobs/runBenchmark';

/** After this many failed runs in a row, retrying alone is not working and a person is asked what to do. */
export const FAILURES_BEFORE_ASKING = 3;
/** Failures only a person can clear: money, or something this workspace is not set up to do. */
const PERSON_FIXABLE = new Set(['Budget admission', 'Capability gap']);

type FailureRun = { status: string; dryRun?: boolean | null; error?: string | null; blocker?: string | null };

/**
 * What a person should be told about a job whose latest run failed, or null when Nucleas will simply try
 * again at the next scheduled run. `runs` is newest first. Finding no lead is not a request for a person.
 */
export function failureRequest(runs: readonly FailureRun[], nextRunAt?: Date | string | null): string | null {
  const live = runs.filter(run => !run.dryRun);
  if (live[0]?.status !== 'failed') return null;
  if (!nextRunAt) return 'The latest run failed and needs help';
  if (PERSON_FIXABLE.has(live[0].blocker ?? '') || PERSON_FIXABLE.has(blockerGroup(live[0].error ?? ''))) return 'The latest run stopped on something only you can change. Open it to see what.';
  const streak = live.findIndex(run => run.status !== 'failed');
  const failures = streak < 0 ? live.length : streak;
  return failures >= FAILURES_BEFORE_ASKING ? `The last ${failures} runs failed. Change the job, pause it, or try once more.` : null;
}
