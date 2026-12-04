import { describe, expect, it } from 'vitest';
import type { ModelCallReceipt } from '@nucleas/ai-core/gateway';
import { completeReceiptUsage } from './receiptUsage';
const call: ModelCallReceipt = { requestedModel: 'model', endpointHost: 'api.example.com', startedAt: '2026-12-04T12:00:00Z', httpStatus: 200, state: 'response_received', inputTokens: 100, outputTokens: 20 };
describe('complete receipt usage', () => {
  it('recovers usage from an invalid answer and includes earlier successful calls', () => {
    expect(completeReceiptUsage([{ ...call, state: 'validated' }, call], 'model')).toEqual({ inputTokens: 200, outputTokens: 40 });
  });
  it('accounts for rejected retries without discarding earlier paid usage', () => {
    expect(completeReceiptUsage([call, { ...call, state: 'http_error', httpStatus: 402 }], 'model')).toEqual({ inputTokens: 100, outputTokens: 20 });
  });
  it('does not equate missing receipts, partial usage or timeouts to zero', () => {
    for (const calls of [undefined, [], [{ ...call, outputTokens: undefined }], [call, { ...call, state: 'transport_error' as const }], [{ ...call, httpStatus: 500, state: 'http_error' as const }], [{ ...call, requestedModel: 'other' }]]) {
      expect(completeReceiptUsage(calls, 'model')).toBeNull();
    }
  });
});
