/** Formatting cannot consume research slots, or be starved by them. Monetary admission still applies to every call. */
export const MAX_FORMAT_CALLS = 4;
export function canCallWorker(formatting: boolean, researchCalls: number, researchLimit: number, formatCalls: number) {
  return formatting ? formatCalls < MAX_FORMAT_CALLS : researchCalls < researchLimit;
}
