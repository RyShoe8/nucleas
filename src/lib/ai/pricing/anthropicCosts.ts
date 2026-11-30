import type { AnthropicCallUsage } from '@nucleas/ai-core/gateway';
import { lookupModelTokenRate } from './modelRates';

/** Native calls request the default 5-minute cache: writes cost 1.25x input. */
export function estimateAnthropicCallMicros(call: AnthropicCallUsage): number | null {
  const rate = lookupModelTokenRate(call.model);
  if (!rate || !call.model.replace(/^anthropic\//, '').startsWith('claude-')) return null;
  const { inputTokens, outputTokens, readTokens, writeTokens } = call;
  if (inputTokens == null || outputTokens == null || ![inputTokens, outputTokens, readTokens, writeTokens].every((n) => Number.isSafeInteger(n) && n >= 0)) return null;
  if (readTokens + writeTokens > inputTokens) return null;
  const tier = rate.longContext && inputTokens > rate.longContext.aboveTokens ? rate.longContext : rate;
  const input = inputTokens - readTokens - writeTokens + readTokens * (rate.cacheReadFactor ?? 0.1) + writeTokens * 1.25;
  const total = Math.round((input * tier.inputMicrosPer1M + outputTokens * tier.outputMicrosPer1M) / 1_000_000);
  return Number.isSafeInteger(total) && total >= 0 ? total : null;
}

/** Price each turn before summing: several short Haiku turns are not one long-context request. */
export function estimateAnthropicCallsMicros(calls: AnthropicCallUsage[]): number | null {
  if (!calls.length) return null;
  let total = 0;
  for (const call of calls) {
    const cost = estimateAnthropicCallMicros(call);
    if (cost === null) return null;
    total += cost;
  }
  return Number.isSafeInteger(total) ? total : null;
}
