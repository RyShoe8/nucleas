import { describe, expect, it, vi } from 'vitest';
import { MAX_TOOL_DESCRIPTION_CHARS, fitToolDescription } from '@nucleas/ai-contracts';
import { fitToolRequest, invokeModelWithTools, type GatewayConfiguration } from './gateway';

const config: GatewayConfiguration = { endpoint: 'https://llm.rogly.net/v1/chat/completions', bearerToken: 'test-secret', model: 'test-model', protocol: 'openai-chat' };
const tool = (name: string, description: string) => ({ type: 'function' as const, function: { name, description, parameters: { type: 'object', properties: {} } } });
const long = Array.from({ length: 400 }, (_, i) => `word${i}`).join(' ');

describe('tool description limit', () => {
  it('trims a long description at a word boundary and leaves short ones untouched', () => {
    const fitted = fitToolDescription(long);
    expect(fitted.length).toBeLessThanOrEqual(MAX_TOOL_DESCRIPTION_CHARS);
    expect(fitted.endsWith('…')).toBe(true);
    expect(long.startsWith(fitted.slice(0, -1))).toBe(true);
    expect(fitted.slice(0, -1)).toMatch(/word\d+$/);
    expect(fitToolDescription('short')).toBe('short');
    expect(fitToolDescription('x'.repeat(2000))).toHaveLength(MAX_TOOL_DESCRIPTION_CHARS);
  });

  it('sends a request whose 12th tool has an oversized description instead of rejecting it', async () => {
    const tools = [...Array.from({ length: 11 }, (_, i) => tool(`tool_${i}`, `Tool ${i}.`)), tool('tool_11', long)];
    let sent: { tools: { function: { name: string; description: string } }[] } | undefined;
    const fetcher = vi.fn<typeof fetch>().mockImplementation(async (_url, init) => {
      sent = JSON.parse(String(init?.body));
      return Response.json({ choices: [{ message: { content: 'ok' }, finish_reason: 'stop' }] });
    });
    const result = await invokeModelWithTools(config, { role: 'worker', messages: [{ role: 'user', content: 'hi' }], maxOutputTokens: 100, tools }, { fetcher });
    expect(result.content).toBe('ok');
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(sent!.tools[11].function.description.length).toBeLessThanOrEqual(MAX_TOOL_DESCRIPTION_CHARS);
    expect(sent!.tools[0].function.description).toBe('Tool 0.');
  });

  it('reports a request that still fails validation as a request problem, not a provider response', async () => {
    const fetcher = vi.fn<typeof fetch>();
    await expect(invokeModelWithTools(config, { role: 'worker', messages: [{ role: 'user', content: 'hi' }], maxOutputTokens: 100, tools: [tool('', 'empty name')] }, { fetcher }))
      .rejects.toMatchObject({ code: 'invalid_response', details: { kind: 'request_schema', validationIssues: expect.stringContaining('tools.0.function.name') } });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('does not mutate the caller’s tool definitions', () => {
    const tools = [tool('a', long)];
    fitToolRequest({ role: 'worker', messages: [{ role: 'user', content: 'hi' }], maxOutputTokens: 100, tools });
    expect(tools[0].function.description).toBe(long);
  });
});
