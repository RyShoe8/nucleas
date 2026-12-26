import { describe, expect, it } from 'vitest';
import { estimateAnthropicCallMicros, estimateAnthropicCallsMicros } from './anthropicCosts';
import { lookupModelTokenRate } from './modelRates';

const haiku = { model: 'claude-haiku-5-5', inputTokens: 100_000, outputTokens: 1000, readTokens: 0, writeTokens: 0 };
describe('native Anthropic cost settlement', () => {
  it('prices cache reads and five-minute writes for the selected model', () => {
    const usage = { inputTokens: 100_000, outputTokens: 1000, readTokens: 80_000, writeTokens: 10_000 };
    expect(estimateAnthropicCallMicros({ ...usage, model: 'claude-opus-5-5' })).toBe(126_000);
    expect(estimateAnthropicCallMicros({ ...usage, model: 'claude-sonnet-5-5' })).toBe(63_000);
    expect(estimateAnthropicCallMicros({ ...usage, model: 'claude-opus-5-6' })).toBe(126_000);
    expect(estimateAnthropicCallMicros({ ...usage, model: 'claude-sonnet-5-6' })).toBe(63_000);
    expect(estimateAnthropicCallMicros({ ...usage, model: 'claude-fable-5-2' })).toBe(236_000);
    expect(estimateAnthropicCallMicros({ ...usage, model: 'claude-fable-5' })).toBe(355_000);
  });
  it('uses Haiku long-context rates only above 100K total input for that one call', () => {
    expect(estimateAnthropicCallMicros(haiku)).toBe(10_500);
    expect(estimateAnthropicCallMicros({ ...haiku, inputTokens: 100_001 })).toBe(52_501);
    expect(estimateAnthropicCallMicros({ ...haiku, inputTokens: 100_001, readTokens: 100_000 })).toBe(7501);
    expect(estimateAnthropicCallsMicros([haiku, haiku])).toBe(21_000);
  });
  it('keeps missing usage or prices unknown and distinguishes genuine zero usage', () => {
    expect(estimateAnthropicCallMicros({ ...haiku, inputTokens: null })).toBeNull();
    expect(estimateAnthropicCallMicros({ ...haiku, model: 'claude-unknown' })).toBeNull();
    expect(estimateAnthropicCallMicros({ ...haiku, readTokens: 100_001 })).toBeNull();
    expect(estimateAnthropicCallsMicros([haiku, { ...haiku, outputTokens: null }])).toBeNull();
    expect(estimateAnthropicCallMicros({ ...haiku, inputTokens: 0, outputTokens: 0 })).toBe(0);
  });
  it('resolves the same rate for direct, router and snapshot ids', () => {
    for (const model of ['claude-opus-5-5', 'anthropic/claude-opus-5.5', 'claude-opus-5-5-20261101']) {
      expect(lookupModelTokenRate(model)).toMatchObject({ inputMicrosPer1M: 4_000_000, cacheReadFactor: 0.05 });
    }
    expect(lookupModelTokenRate('claude-haiku-4-5')).toMatchObject({ inputMicrosPer1M: 1_000_000 });
  });
});
