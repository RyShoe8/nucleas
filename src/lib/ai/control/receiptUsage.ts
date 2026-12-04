import type { ModelCallReceipt } from '@nucleas/ai-core/gateway';

/** Recover usage only when every attempted request has an accounted-for outcome. */
export function completeReceiptUsage(calls: ModelCallReceipt[] | undefined, model: string) {
  if (!calls?.length) return null;
  let inputTokens = 0;
  let outputTokens = 0;
  for (const call of calls) {
    if (call.requestedModel !== model) return null;
    if (call.state === 'http_error' && [400, 401, 402, 403, 404, 422, 429].includes(call.httpStatus ?? 0)) continue;
    if (call.httpStatus !== 200 || !['response_received', 'validated'].includes(call.state)) return null;
    if (!Number.isSafeInteger(call.inputTokens) || !Number.isSafeInteger(call.outputTokens)
      || call.inputTokens! < 0 || call.outputTokens! < 0) return null;
    inputTokens += call.inputTokens!;
    outputTokens += call.outputTokens!;
  }
  return Number.isSafeInteger(inputTokens) && Number.isSafeInteger(outputTokens) ? { inputTokens, outputTokens } : null;
}
