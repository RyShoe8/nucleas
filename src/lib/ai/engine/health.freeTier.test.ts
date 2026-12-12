import { describe, expect, it } from 'vitest';
import { providerErrorMetadata } from '@nucleas/ai-core/gateway';
import { failurePolicy } from './health';

describe('OrcaRouter free-tier rejections', () => {
  it('cools down the free credential on capacity refusal without treating it as a billing failure',()=>{
    expect(failurePolicy({provider:'orcarouter',httpStatus:429,reason:'err_free_rate',retryAfterSeconds:37})).toMatchObject({scope:'credential',baseCooldownMs:37000,category:'rate_limit',exact:true});
    expect(failurePolicy({provider:'orcarouter',httpStatus:429,message:'Free model capacity is limited right now. Add credits for higher limits.'})).toMatchObject({scope:'credential',baseCooldownMs:120000,category:'rate_limit',exact:true});
  });
  it('reads reason and wait time from the error body or header', () => {
    const body = JSON.stringify({ error: { code: 'free_rate_limited', metadata: { reason: 'err_free_rate', retry_after_seconds: 37 } } });
    expect(providerErrorMetadata(body)).toEqual({ providerReason: 'err_free_rate', retryAfterSeconds: 37 });
    expect(providerErrorMetadata('not json', '12')).toEqual({ retryAfterSeconds: 12 });
  });
  it('benches only the model for exactly the time given', () => {
    expect(failurePolicy({ httpStatus: 429, reason: 'err_free_rate', retryAfterSeconds: 37 })).toMatchObject({ scope: 'model', baseCooldownMs: 37_000, exact: true });
    expect(failurePolicy({ httpStatus: 429, reason: 'err_free_rate' })).toMatchObject({ scope: 'model', baseCooldownMs: 60_000, exact: true });
  });
  it('does not bench on the prompt cap, and benches the key when access is denied', () => {
    expect(failurePolicy({ httpStatus: 400, reason: 'err_free_prompt_cap' })).toBeNull();
    expect(failurePolicy({ httpStatus: 429, reason: 'err_free_access_denied' })).toMatchObject({ scope: 'credential', category: 'credentials' });
  });
  it('honors Google RetryInfo on a wrapped Gemini quota response', () => {
    const details = [{ '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay: '165.4s' }];
    const metadata = providerErrorMetadata(JSON.stringify([{ error: { details } }]), '10');
    expect(metadata.retryAfterSeconds).toBe(166);
    expect(failurePolicy({ provider: 'google', httpStatus: 429, ...metadata })).toMatchObject({ scope: 'credential', baseCooldownMs: 166000, exact: true });
  });
  it('leaves other 429s as before', () => {
    expect(failurePolicy({ httpStatus: 429 })).toMatchObject({ scope: 'credential', baseCooldownMs: 120_000 });
  });
});
