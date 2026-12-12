import { describe, expect, it, vi } from 'vitest';
vi.mock('server-only', () => ({}));
import { canUseFreeBudgetRoute, canUseStandIn, providerRefusedAccount } from './companyChat';

const status = (text: string, debugHint = '', costMicros = 0) => ({ requestId: 'r', role: 'status' as const, text, debugHint, costMicros });

describe('when another provider should take over a call', () => {
  it('takes over when the provider refused the account before doing anything', () => {
    expect(providerRefusedAccount(status('The remote model endpoint was unreachable or returned an error. Google returned HTTP 402: Your prepayment credits are depleted.', 'code=unavailable kind=http httpStatus=402'))).toBe(true);
    expect(providerRefusedAccount(status('Remote authentication was rejected.', 'code=credentials httpStatus=401'))).toBe(true);
    expect(providerRefusedAccount(status('OpenRouter returned HTTP 402: requires more credits.'))).toBe(true);
  });

  it('leaves rate limits, timeouts, answers, and calls that already cost something to the usual handling', () => {
    expect(providerRefusedAccount(status('The remote provider rate-limited this request.', 'httpStatus=429'))).toBe(false);
    expect(providerRefusedAccount(status('gpt took longer than 120 seconds to answer and was stopped.', 'kind=timeout'))).toBe(false);
    expect(providerRefusedAccount({ requestId: 'r', role: 'assistant', text: 'Your credits are fine.' })).toBe(false);
    expect(providerRefusedAccount(status('Google returned HTTP 402: credits depleted.', 'httpStatus=402', 1200))).toBe(false);
    expect(providerRefusedAccount({ ...status('Google returned HTTP 402: credits depleted.', 'httpStatus=402'), costMicros: null })).toBe(false);
    expect(providerRefusedAccount({ ...status('Monthly quota exceeded.'), failureCategory: 'budget_exhausted' })).toBe(false);
  });
});


describe('safe timeout recovery', () => {
  it('recovers a rate limit after read-only research but never replays writes or unknown tools',()=>{
    const rate={...status('Capacity limited','httpStatus=429'),failureCategory:'rate_limit',noProviderFee:true};
    expect(canUseStandIn({...rate,toolsUsed:[]})).toBe(true);
    expect(canUseStandIn({...rate,toolsUsed:['web_search','web_fetch','browser_navigate']})).toBe(true);
    expect(canUseStandIn({...rate,toolsUsed:['publish_post']})).toBe(false);
    expect(canUseStandIn({...rate,toolsUsed:['custom_tool']})).toBe(false);
    expect(canUseStandIn({...rate,toolsUsed:undefined})).toBe(false);
  });
  const timeout = { requestId: 't', role: 'status' as const, text: 'Timed out', failureCategory: 'unavailable', debugHint: 'kind=timeout', toolsUsed: [] as string[] };
  it('requires explicit evidence that no tools ran', () => {
    expect(canUseStandIn(timeout)).toBe(true);
    expect(canUseStandIn({ ...timeout, toolsUsed: undefined })).toBe(false);
    expect(canUseStandIn({ ...timeout, toolsUsed: ['publish_post'] })).toBe(false);
    expect(canUseStandIn({ ...timeout, failureCategory: 'cancelled' })).toBe(false);
    expect(canUseStandIn({ ...timeout, failureCategory: 'budget_exhausted' })).toBe(false);
    expect(canUseStandIn({ ...timeout, debugHint: 'kind=http httpStatus=400' })).toBe(false);
    expect(canUseStandIn({ ...status('Account refused', 'httpStatus=402'), toolsUsed: ['publish_post'] })).toBe(false);
  });
});

it('moves only an unspent reservation refusal to a free route', () => {
  const denied = { ...status('AI budget cannot reserve $2.00'), reservedMicros: 0, failureCategory: 'budget_exhausted', noProviderFee: false };
  expect(canUseFreeBudgetRoute(denied)).toBe(true);
  expect(canUseFreeBudgetRoute({ ...denied, text: 'Processing is disabled' })).toBe(false);
  expect(canUseFreeBudgetRoute({ ...denied, toolsUsed: ['publish_post'] })).toBe(false);
  expect(canUseFreeBudgetRoute({ ...denied, costMicros: null })).toBe(false);
});
