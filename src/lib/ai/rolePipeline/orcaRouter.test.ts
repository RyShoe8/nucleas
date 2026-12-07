import { describe, expect, it } from 'vitest';
import { getModelProvider, isModelAllowedForProvider, isOrcaRouterFreeModel } from './providerCatalog';
import { lookupModelTokenRate } from '@/lib/ai/pricing/modelRates';
import { isFreeCredential } from './modelMeta';

describe('OrcaRouter free models', () => {
  it('allows only free model ids', () => {
    expect(isModelAllowedForProvider('orcarouter', 'orcarouter/free')).toBe(true);
    expect(isModelAllowedForProvider('orcarouter', 'tencent/hy3-free')).toBe(true);
    expect(isModelAllowedForProvider('orcarouter', 'deepseek/deepseek-v4-flash')).toBe(false);
    expect(isOrcaRouterFreeModel('z-ai/glm-5.3-flash')).toBe(false);
  });
  it('treats the credential as free', () => {
    expect(isFreeCredential({ provider: 'orcarouter', tier: 'commercial' })).toBe(true);
  });
});

describe('OrcaRouter paid models', () => {
  it('takes paid ids and refuses free ones', () => {
    expect(isModelAllowedForProvider('orcarouter_paid', 'anthropic/claude-opus-5.5')).toBe(true);
    expect(isModelAllowedForProvider('orcarouter_paid', 'tencent/hy3-free')).toBe(false);
    expect(isModelAllowedForProvider('orcarouter_paid', 'orcarouter/free')).toBe(false);
  });
  it('is a paid credential', () => {
    expect(isFreeCredential({ provider: 'orcarouter_paid', tier: 'commercial' })).toBe(false);
  });
  it('has a list price for every curated model, so spend settles', () => {
    for (const model of getModelProvider('orcarouter_paid')!.models) {
      expect(lookupModelTokenRate(model.id), model.id).not.toBeNull();
    }
  });
});
