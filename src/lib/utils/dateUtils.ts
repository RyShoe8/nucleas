/**
 * Safely parse a date value, returning undefined if invalid
 * @param dateValue - Date string, Date object, or undefined
 * @returns Valid Date object or undefined
 */
export function parseDateSafe(dateValue: string | Date | undefined | null): Date | undefined {
  if (!dateValue) return undefined;
  if (dateValue instanceof Date) {
    return isNaN(dateValue.getTime()) ? undefined : dateValue;
  }
  const parsed = new Date(dateValue);
  return isNaN(parsed.getTime()) ? undefined : parsed;
}

/**
 * Get default task dates (start: now, end: one week from now)
 */
export function getDefaultTaskDates(): { startDate: Date; endDate: Date } {
  const now = new Date();
  const oneWeekLater = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
  return { startDate: now, endDate: oneWeekLater };
}

/** Normalize a task date to UTC midnight, or undefined when unset/invalid. */
export function parseOptionalTaskDate(value: unknown): Date | undefined {
  if (value === null || value === undefined || value === '') return undefined;
  if (typeof value !== 'string' && !(value instanceof Date)) return undefined;
  const parsed = parseDateSafe(value);
  if (!parsed) return undefined;
  return new Date(
    Date.UTC(parsed.getUTCFullYear(), parsed.getUTCMonth(), parsed.getUTCDate())
  );
}

/**
 * Parse task date from API/client payload.
 * null/'' = explicitly cleared; undefined = use fallback when provided (new tasks).
 */
export function resolveTaskDateInput(
  value: unknown,
  options?: { fallback?: Date }
): Date | null {
  if (value === null || value === '') return null;
  if (value === undefined) {
    return options?.fallback ?? null;
  }
  return parseOptionalTaskDate(value) ?? options?.fallback ?? null;
}
