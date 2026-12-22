import { describe, expect, it } from 'vitest';
import { assertBudgetReservation } from './governance';

describe('budget arithmetic', () => {
  it('counts parallel reservations', () => {
    expect(() => assertBudgetReservation(100, 20, 50, 30)).not.toThrow();
    expect(() => assertBudgetReservation(100, 20, 50, 31)).toThrow();
  });
  it.each([-1, NaN, Infinity, 0.5, Number.MAX_SAFE_INTEGER + 1])('rejects unsafe amounts', n => {
    expect(() => assertBudgetReservation(100, 0, 0, n)).toThrow();
  });
});
