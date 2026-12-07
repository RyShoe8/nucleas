import { describe, expect, it } from 'vitest';
import type { Selection } from '@/lib/ai/engine/select';
import { formatRecoveryChoice, formatRecoveryLevel } from './formatRecoveryPolicy';

describe('shared format recovery routing', () => {
  const free = { model: 'free-writer', profileId: 'local', free: true, label: 'Local' };
  const paid = { model: 'paid-writer', profileId: 'remote', free: false, label: 'Remote' };
  const route: Selection = { need: 'write', level: 'medium', primary: free, fallback: paid, source: 'auto' };
  it('uses free synthesis before the selected paid fallback', () => {
    expect(formatRecoveryChoice(route, 0)).toEqual(free);
    expect(formatRecoveryChoice(route, 1)).toEqual(paid);
  });
  it('keeps Low and Free recovery free and preserves other ceilings', () => {
    expect(['free', 'low', 'medium', 'high'].map(level => formatRecoveryLevel(level as Selection['level'])))
      .toEqual(['free', 'free', 'medium', 'high']);
  });
  it('handles an alternate route with no free model or no eligible model', () => {
    expect(formatRecoveryChoice({ ...route, primary: paid, fallback: null }, 1)).toEqual(paid);
    expect(formatRecoveryChoice({ ...route, primary: null, fallback: null }, 1)).toBeNull();
  });
});
