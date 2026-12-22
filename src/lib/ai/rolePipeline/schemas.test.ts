import { describe, expect, it } from 'vitest';
import { modelProfileCreateSchema } from '@/lib/ai/rolePipeline/schemas';
import { getModelProvider, isModelAllowedForProvider } from '@/lib/ai/rolePipeline/providerCatalog';

describe('role pipeline schemas', () => {

  it('requires endpoint for custom company credentials', () => {
    expect(() =>
      modelProfileCreateSchema.parse({
        label: 'Custom host',
        provider: 'custom',
        tier: 'local_remote',
        apiKey: 'secret',
      })
    ).toThrow();
  });

  it('allows company credentials without a fixed model', () => {
    const parsed = modelProfileCreateSchema.parse({
      label: 'OpenAI',
      provider: 'openai',
      tier: 'commercial',
      apiKey: 'sk-test',
    });
    expect(parsed.provider).toBe('openai');
    expect(parsed.model).toBeUndefined();
  });

  it('accepts a direct Anthropic company credential', () => {
    const parsed = modelProfileCreateSchema.parse({
      label: 'Anthropic',
      provider: 'anthropic',
      tier: 'commercial',
      apiKey: 'sk-ant-api03-test',
    });
    expect(parsed.provider).toBe('anthropic');
  });
});

describe('isModelAllowedForProvider', () => {
  it('allows catalog models for a company and freeform for custom', () => {
    expect(isModelAllowedForProvider('openai', 'gpt-5.6-sol')).toBe(true);
    expect(isModelAllowedForProvider('openai', 'not-a-real-model')).toBe(false);
    expect(isModelAllowedForProvider('custom', 'Qwen/local-model')).toBe(true);
  });

  it('keeps direct Anthropic and OpenRouter Claude model ids distinct', () => {
    expect(getModelProvider('anthropic')?.endpoint).toBe('https://api.anthropic.com/v1/chat/completions');
    expect(isModelAllowedForProvider('anthropic', 'claude-sonnet-5')).toBe(true);
    expect(isModelAllowedForProvider('anthropic', 'anthropic/claude-sonnet-5')).toBe(false);
    expect(isModelAllowedForProvider('openrouter', 'anthropic/claude-sonnet-5')).toBe(true);
  });
});
