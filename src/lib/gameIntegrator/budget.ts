/**
 * The per-run model budget. A run stops calling models once what it has spent,
 * plus a reserve for the call it is about to make, would pass the cap. Calls
 * whose provider reports no usage are charged the reserve, so an unknown price
 * can never let a run spend without limit.
 */
export const DEFAULT_RUN_BUDGET_MICROS = 5_000_000;

export class RunBudget {
  spentMicros = 0;
  unknownCalls = 0;

  constructor(readonly capMicros = DEFAULT_RUN_BUDGET_MICROS, readonly reserveMicros = 400_000) {}

  /** Whether one more call of about `reserve` fits under the cap. */
  canSpend(reserve = this.reserveMicros): boolean {
    return this.spentMicros + reserve <= this.capMicros;
  }

  charge(costMicros: number | null): void {
    if (costMicros === null || !Number.isFinite(costMicros)) {
      this.unknownCalls++;
      this.spentMicros += this.reserveMicros;
      return;
    }
    this.spentMicros += Math.max(0, Math.round(costMicros));
  }

  get remainingMicros(): number {
    return Math.max(0, this.capMicros - this.spentMicros);
  }
}

export const formatDollars = (micros: number) => `$${(micros / 1_000_000).toFixed(2)}`;
