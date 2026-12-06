import { describe, expect, it } from 'vitest';
import { isModelAllowedForProvider, isOrcaRouterFreeModel } from './providerCatalog';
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
