import { describe, expect, it, vi } from 'vitest';
import {
  mapOpenAiModelsResponse,
  discoverOpenAiCompatibleModels,
  modelsUrlFromChatEndpoint,
} from '@/lib/ai/rolePipeline/discoverModels';
import {
  cleanedCompanyLabel,
  companyDisplayName,
} from '@/lib/ai/rolePipeline/providerCatalog';

describe('modelsUrlFromChatEndpoint', () => {
  it('discovers direct Claude using native headers and metadata', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify({ data: [
      { id: 'claude-opus-5-5', max_input_tokens: 200000, capabilities: { thinking: { supported: true }, image_input: { supported: true } } },
      { id: 'retired-model', lifecycle: 'retired' },
    ] })));
    const result = await discoverOpenAiCompatibleModels({ endpoint: 'https://api.anthropic.com/v1/messages', bearerToken: 'test-only', fetcher });
    const [url, options] = fetcher.mock.calls[0];
    expect(String(url)).toBe('https://api.anthropic.com/v1/models?limit=1000');
    expect(options?.headers).toMatchObject({ 'x-api-key': 'test-only', 'anthropic-version': expect.any(String) });
    expect(result.error).toBeNull();
    expect(result.models).toHaveLength(1);
    expect(result.models[0]).toMatchObject({ id: 'claude-opus-5-5', contextTokens: 200000, info: { reasoning: true, vision: true } });
  });

  it('maps chat completions to models', () => {
    expect(
      modelsUrlFromChatEndpoint('https://api.example.com/v1/chat/completions').href
    ).toBe('https://api.example.com/v1/models');
  });

  it('appends models under an API root', () => {
    expect(modelsUrlFromChatEndpoint('https://llm.example.com/v1').href).toBe(
      'https://llm.example.com/v1/models'
    );
  });

  it('maps Anthropic OpenAI compatibility chat to the direct models endpoint', () => {
    expect(modelsUrlFromChatEndpoint('https://api.anthropic.com/v1/chat/completions').href).toBe(
      'https://api.anthropic.com/v1/models'
    );
  });

  it('keeps an existing models path', () => {
    expect(modelsUrlFromChatEndpoint('https://api.example.com/v1/models').href).toBe(
      'https://api.example.com/v1/models'
    );
  });

  it('rejects non-https endpoints', () => {
    expect(() => modelsUrlFromChatEndpoint('http://api.example.com/v1/chat/completions')).toThrow();
  });
});

describe('mapOpenAiModelsResponse', () => {
  it('maps and sorts OpenAI-style data ids', () => {
    const mapped = mapOpenAiModelsResponse({
      data: [{ id: 'zeta' }, { id: 'alpha' }, { id: 'alpha' }, { id: '' }, null],
    });
    expect(mapped.map((item) => item.id)).toEqual(['alpha', 'zeta']);
    expect(mapped[0]?.label).toBe('alpha');
    expect(mapped[0]?.bestAt).toBeTruthy();
    expect(mapped[0]?.strengths.length).toBeGreaterThan(0);
  });

  it('returns empty for invalid bodies', () => {
    expect(mapOpenAiModelsResponse(null)).toEqual([]);
    expect(mapOpenAiModelsResponse({ data: 'nope' })).toEqual([]);
  });
});

describe('companyDisplayName / cleanedCompanyLabel', () => {
  it('uses catalog company name for known providers', () => {
    expect(companyDisplayName({ label: 'OpenAI · GPT-4o mini', provider: 'openai' })).toBe('OpenAI');
    expect(cleanedCompanyLabel({ label: 'OpenAI · GPT-4o mini', provider: 'openai' })).toBe('OpenAI');
  });

  it('strips trailing model suffix for custom hosts', () => {
    expect(companyDisplayName({ label: 'Home Lab · Qwen', provider: 'custom' })).toBe('Home Lab');
    expect(cleanedCompanyLabel({ label: 'Home Lab · Qwen', provider: 'custom' })).toBe('Home Lab');
  });

  it('leaves company-only labels alone', () => {
    expect(companyDisplayName({ label: 'OpenAI', provider: 'openai' })).toBe('OpenAI');
    expect(cleanedCompanyLabel({ label: 'OpenAI', provider: 'openai' })).toBeNull();
  });
});

describe('provider-reported price and features', () => {
  it('reads OpenRouter pricing (USD per token) and supported features per model', () => {
    const models = mapOpenAiModelsResponse({
      data: [
        { id: 'anthropic/claude-sonnet-5.5', pricing: { prompt: '0.000003', completion: '0.000015' }, supported_parameters: ['tools', 'reasoning', 'temperature'], architecture: { input_modalities: ['text', 'image'] } },
        { id: 'openrouter/auto', pricing: { prompt: '-1', completion: '-1' } },
        { id: 'some/free-variant', pricing: { prompt: '0', completion: '0' } },
        { id: 'plain/model' },
      ],
    });
    const byId = Object.fromEntries(models.map((m) => [m.id, m.info]));
    expect(byId['anthropic/claude-sonnet-5.5']).toEqual({ inputPer1M: 3, outputPer1M: 15, tools: true, reasoning: true, vision: true });
    expect(byId['openrouter/auto']).toBeNull();
    expect(byId['some/free-variant']).toBeNull();
    expect(byId['plain/model']).toBeNull();
  });
});
