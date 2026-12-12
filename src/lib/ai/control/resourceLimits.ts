/** Provider calls, active research jobs and fan-out are independent limits. */
export const ROGLY_CONCURRENCY = 6;
export const RESEARCH_CONCURRENCY = 3;
export const CHECKS_PER_JOB = 2;

/** Finish the current group before propagating a failure or starting another group. */
export async function independentChecks<T, R>(items: readonly T[], check: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = [];
  for (let i = 0; i < items.length; i += CHECKS_PER_JOB) {
    const group = await Promise.allSettled(items.slice(i, i + CHECKS_PER_JOB).map(check));
    for (const item of group) {
      if (item.status === 'rejected') throw item.reason;
      results.push(item.value);
    }
  }
  return results;
}
