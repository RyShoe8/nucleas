import { expect, it } from 'vitest';
import { canCallWorker, MAX_FORMAT_CALLS } from './workCallBudget';
it('reserves formatting capacity after link research has consumed both calls', () => {
  expect(canCallWorker(false, 2, 2, 0)).toBe(false);
  expect(canCallWorker(true, 2, 2, 0)).toBe(true);
  expect(canCallWorker(true, 2, 2, 1)).toBe(true);
});
it('bounds format recovery across all candidates without consuming new research slots', () => {
  expect(canCallWorker(true, 0, 2, MAX_FORMAT_CALLS)).toBe(false);
  expect(canCallWorker(false, 0, 2, MAX_FORMAT_CALLS)).toBe(true);
});
