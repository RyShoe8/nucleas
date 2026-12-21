/** Formatting cannot consume research slots, or be starved by them. Monetary admission still applies to every call. */
export const MAX_FORMAT_CALLS = 4;
/** Room for a full result even when a model starts with some reasoning before the JSON. */
export const FORMAT_MAX_TOKENS = 12000;
export function canCallWorker(formatting: boolean, researchCalls: number, researchLimit: number, formatCalls: number) {
  return formatting ? formatCalls < MAX_FORMAT_CALLS : researchCalls < researchLimit;
}
