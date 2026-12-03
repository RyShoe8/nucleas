import { expect, it } from 'vitest';
import { spendSeries } from './spendSeries';
it('does not invent future spending; retains small costs and flags incomplete days', () => {
  const series = spendSeries([{ date: '2026-12-02', costMicros: 1234, runs: 2, unknownCostRuns: 1 }], '2026-12', new Date('2026-12-03T06:00:00Z'));
  expect(series).toHaveLength(3);
  expect(series[0].value).toBe(0);
  expect(series[1].value).toBe(1234);
  expect(series[1].detail).toContain('total incomplete');
  expect(series[2].detail).toContain('day in progress');
});
it('includes all days in a completed leap-year month', () => {
  expect(spendSeries([], '2024-02', new Date('2026-12-03'))).toHaveLength(29);
});
it('shows an unknown-only day as unavailable instead of zero', () => {
  expect(spendSeries([{ date: '2026-12-02', costMicros: 0, runs: 1, unknownCostRuns: 1 }], '2026-12', new Date('2026-12-03'))[1].value).toBeNull();
});
