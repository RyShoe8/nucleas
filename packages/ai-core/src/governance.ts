/** Integer micro-USD accounting; storage must reserve atomically, not read then write. */
export function assertBudgetReservation(limit: number, spent: number, reserved: number, requested: number) {
  if (![limit, spent, reserved, requested].every(n => Number.isSafeInteger(n) && n >= 0) ||
    !Number.isSafeInteger(spent + reserved + requested) || spent + reserved + requested > limit) {
    throw new Error('Budget unavailable.');
  }
}
