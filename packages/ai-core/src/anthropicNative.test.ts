import { describe, expect, it, vi } from 'vitest';
import { anthropicRequestBody, fromAnthropicResponse, toAnthropicMessages } from './anthropicNative';
import { invokeModel, invokeModelWithTools, withCacheTally, type GatewayConfiguration } from './gateway';

const direct: GatewayConfiguration = { endpoint: 'https://api.anthropic.com/v1/chat/completions', bearerToken: 'sk-ant-test-key', model: 'claude-opus-5-5', protocol: 'openai-chat' };
const tools = [{ type: 'function' as const, function: { name: 'web_search', description: 'Search the web', parameters: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] } } }];
const native = (body: Record<string, unknown>) => Response.json({ type: 'message', ...body });
const sent = (fetcher: ReturnType<typeof vi.fn>) => ({ url: String(fetcher.mock.calls[0][0]), init: fetcher.mock.calls[0][1] as RequestInit, body: JSON.parse(String((fetcher.mock.calls[0][1] as RequestInit).body)) });

describe('chat-completions messages in Anthropic form', () => {
  it('retains the native provider response identity before conversion', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(native({ id: 'msg_native_test', model: 'claude-reported-model', content: [{type: 'text', text: 'Verified reply'}], stop_reason: 'end_turn', usage: {input_tokens: 10, output_tokens: 3} }));
    await withCacheTally(async tally => {
      await invokeModel(direct, {role: 'worker', messages: [{role: 'user', content: 'Reply'}], maxOutputTokens: 100}, {fetcher});
      expect(tally.calls).toEqual([expect.objectContaining({endpointHost: 'api.anthropic.com', requestedModel: direct.model, reportedModel: 'claude-reported-model', responseId: 'msg_native_test', state: 'validated'})]);
    });
  });
  it('keeps bounded frame evidence on the shared native and compatible provider paths',async()=>{
    const image='data:image/jpeg;base64,YWJj';
    const fetcher=vi.fn<typeof fetch>().mockResolvedValue(native({content:[{type:'text',text:'Observed frame'}],stop_reason:'end_turn',usage:{input_tokens:22,output_tokens:3}}));
    await invokeModel(direct,{role:'worker',messages:[{role:'user',content:'Inspect this frame'}],images:[image],maxOutputTokens:100},{fetcher});
    expect(sent(fetcher).body.messages[0].content).toContainEqual({type:'image',source:{type:'base64',media_type:'image/jpeg',data:'YWJj'}});
    const compatible=vi.fn<typeof fetch>().mockResolvedValue(Response.json({choices:[{message:{content:'Observed frame'},finish_reason:'stop'}],usage:{prompt_tokens:22,completion_tokens:3}}));
    await invokeModel({...direct,endpoint:'https://openrouter.ai/api/v1/chat/completions'},{role:'worker',messages:[{role:'user',content:'Inspect this frame'}],images:[image],maxOutputTokens:100},{fetcher:compatible});
    expect(sent(compatible).body.messages[0].content).toContainEqual({type:'image_url',image_url:{url:image}});
    await expect(invokeModel(direct,{role:'worker',messages:[{role:'user',content:'Inspect'}],images:['https://untrusted.example/image'],maxOutputTokens:100},{fetcher})).rejects.toThrow();
  });
  it('hoists system prompts, turns tool calls and results into blocks, and merges same-role turns', () => {
    const out = toAnthropicMessages([
      { role: 'system', content: 'You are Nucleas.' },
      { role: 'user', content: 'Find slot apps' },
      { role: 'assistant', content: '', tool_calls: [{ id: 'c1', type: 'function', function: { name: 'web_search', arguments: '{"query":"slot apps"}' } }, { id: 'c2', type: 'function', function: { name: 'web_search', arguments: 'not json' } }] },
      { role: 'tool', tool_call_id: 'c1', content: 'result one' },
      { role: 'tool', tool_call_id: 'c2', content: '' },
      { role: 'system', content: 'Be brief.' },
      { role: 'user', content: 'Thanks' },
    ]);
    expect(out.system).toBe('You are Nucleas.\nBe brief.');
    expect(out.messages).toEqual([
      { role: 'user', content: [{ type: 'text', text: 'Find slot apps' }] },
      { role: 'assistant', content: [
        { type: 'tool_use', id: 'c1', name: 'web_search', input: { query: 'slot apps' } },
        { type: 'tool_use', id: 'c2', name: 'web_search', input: { raw: 'not json' } },
      ] },
      // Both results in one user turn, before the user's next words.
      { role: 'user', content: [
        { type: 'tool_result', tool_use_id: 'c1', content: 'result one' },
        { type: 'tool_result', tool_use_id: 'c2', content: '(no output)' },
        { type: 'text', text: 'Thanks' },
      ] },
    ]);
  });

  it('asks for caching only when told to, and maps a JSON schema to structured output', () => {
    const base = { model: 'claude-opus-5-5', messages: [{ role: 'user' as const, content: 'hi' }], maxOutputTokens: 100 };
    expect(anthropicRequestBody(base)).not.toHaveProperty('cache_control');
    expect(anthropicRequestBody({ ...base, cache: true }).cache_control).toEqual({ type: 'ephemeral' });
    expect(anthropicRequestBody({ ...base, responseFormat: { type: 'json_schema', name: 'plan', schema: { type: 'object' } } }).output_config).toEqual({ format: { type: 'json_schema', schema: { type: 'object' } } });
    // No temperature or other sampling fields: API version 2026-10-21 rejects them.
    expect(Object.keys(anthropicRequestBody({ ...base, tools, cache: true })).sort()).toEqual(['cache_control', 'max_tokens', 'messages', 'model', 'tools']);
  });

  it('reads a native reply as a chat completion, keeping native usage', () => {
    expect(fromAnthropicResponse({
      type: 'message',
      model: 'claude-opus-5-5',
      content: [{ type: 'thinking', thinking: '' }, { type: 'text', text: 'Looking it up.' }, { type: 'tool_use', id: 'tu1', name: 'web_search', input: { query: 'x' } }],
      stop_reason: 'tool_use',
      usage: { input_tokens: 20, output_tokens: 5, cache_read_input_tokens: 4000, cache_creation_input_tokens: 0 },
    })).toEqual({
      model: 'claude-opus-5-5',
      choices: [{ message: { content: 'Looking it up.', tool_calls: [{ id: 'tu1', type: 'function', function: { name: 'web_search', arguments: '{"query":"x"}' } }] }, finish_reason: 'tool_calls' }],
      usage: { input_tokens: 20, output_tokens: 5, cache_read_input_tokens: 4000, cache_creation_input_tokens: 0 },
    });
  });
});

describe('the gateway with a direct Anthropic key', () => {
  it('calls the native Messages API for a tool loop, cached, and counts the cache tokens', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(native({
      content: [{ type: 'tool_use', id: 'tu1', name: 'web_search', input: { query: 'slots' } }],
      stop_reason: 'tool_use',
      usage: { input_tokens: 100, output_tokens: 20, cache_read_input_tokens: 5000, cache_creation_input_tokens: 300 },
    }));
    const request = { role: 'worker' as const, messages: [{ role: 'system' as const, content: 'Rules' }, { role: 'user' as const, content: 'Search slots' }], maxOutputTokens: 1000, tools };
    const { result, tally } = await withCacheTally(async (tally) => ({ result: await invokeModelWithTools({ ...direct, promptCache: true }, request, { fetcher }), tally }));

    const call = sent(fetcher);
    expect(call.url).toBe('https://api.anthropic.com/v1/messages');
    expect(call.init.headers).toMatchObject({ 'x-api-key': 'sk-ant-test-key', 'anthropic-version': '2026-10-21' });
    expect(call.init.headers).not.toHaveProperty('Authorization');
    expect(call.body).toMatchObject({ model: 'claude-opus-5-5', system: 'Rules', max_tokens: 1000, cache_control: { type: 'ephemeral' }, tools: [{ name: 'web_search', input_schema: { type: 'object', required: ['query'] } }] });
    expect(result).toMatchObject({ toolCalls: [{ id: 'tu1', function: { name: 'web_search', arguments: '{"query":"slots"}' } }], finishReason: 'tool_calls', inputTokens: 5400, outputTokens: 20 });
    expect(tally).toMatchObject({ readTokens: 5000, writeTokens: 300, anthropicCalls: [{ model: direct.model, inputTokens: 5400, outputTokens: 20, readTokens: 5000, writeTokens: 300 }] });
    expect(tally.calls).toEqual([expect.objectContaining({ endpointHost: 'api.anthropic.com', state: 'validated', reportedModel: undefined })]);
  });

  it('sends a single plain call natively without caching, and keeps other hosts on chat completions', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(native({ content: [{ type: 'text', text: 'Hello' }], stop_reason: 'end_turn', usage: { input_tokens: 10, output_tokens: 2 } }));
    const result = await invokeModel({ ...direct, promptCache: true }, { role: 'architect', messages: [{ role: 'user', content: 'hi' }], maxOutputTokens: 100 }, { fetcher });
    expect(result).toMatchObject({ content: 'Hello', finishReason: 'stop', inputTokens: 10, outputTokens: 2 });
    expect(sent(fetcher).body).not.toHaveProperty('cache_control');

    const openrouter = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ choices: [{ message: { content: 'ok' }, finish_reason: 'stop' }] }));
    await invokeModel({ ...direct, endpoint: 'https://openrouter.ai/api/v1/chat/completions', model: 'anthropic/claude-opus-5.5' }, { role: 'architect', messages: [{ role: 'user', content: 'hi' }], maxOutputTokens: 100 }, { fetcher: openrouter });
    expect(sent(openrouter).url).toBe('https://openrouter.ai/api/v1/chat/completions');
  });

  it('reports a rejected key as a credentials problem without echoing it', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify({ type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key sk-ant-test-key' } }), { status: 401 }));
    const failure = await invokeModel(direct, { role: 'architect', messages: [{ role: 'user', content: 'hi' }], maxOutputTokens: 100 }, { fetcher }).catch((e) => e);
    expect(failure).toMatchObject({ code: 'credentials' });
    expect(JSON.stringify(failure.details)).not.toContain('sk-ant-test-key');
  });

  it('round-trips signed thinking and redacted blocks without displaying or leaking them to other hosts', async () => {
    const blocks = [
      { type: 'thinking', thinking: 'provider-private text', signature: 'signed-value' },
      { type: 'redacted_thinking', data: 'opaque-value' },
      { type: 'text', text: 'Checking.' },
      { type: 'tool_use', id: 'tu1', name: 'web_search', input: { query: 'weather' } },
    ];
    const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(native({ content: blocks, stop_reason: 'tool_use', usage: null }))
      .mockResolvedValueOnce(native({ content: [{ type: 'text', text: 'Done' }], stop_reason: 'end_turn', usage: null }));
    const request = { role: 'worker' as const, messages: [{ role: 'user' as const, content: 'Check' }], tools, maxOutputTokens: 100 };
    const first = await invokeModelWithTools(direct, request, { fetcher });
    expect(first.content).toBe('Checking.');
    const history = [...request.messages, { role: 'assistant' as const, content: first.content, tool_calls: first.toolCalls, providerContinuation: first.providerContinuation }, { role: 'tool' as const, tool_call_id: 'tu1', content: 'Sunny' }];
    await invokeModelWithTools(direct, { ...request, messages: history }, { fetcher });
    const next = JSON.parse(String(fetcher.mock.calls[1][1]?.body));
    expect(next.messages[1].content).toEqual(blocks);
    expect(toAnthropicMessages(history, 'claude-sonnet-5-5').messages[1].content.some((b) => b.type === 'thinking')).toBe(false);

    const router = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ choices: [{ message: { content: 'ok' } }] }));
    await invokeModelWithTools({ ...direct, endpoint: 'https://openrouter.ai/api/v1/chat/completions' }, { ...request, messages: history }, { fetcher: router });
    expect(JSON.stringify(sent(router).body)).not.toMatch(/providerContinuation|provider-private|signed-value|opaque-value/);
  });

  it('uses native Messages even for prompted tools and expresses JSON-object mode in the prompt', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(native({ content: [{ type: 'text', text: 'Done' }], stop_reason: 'end_turn', usage: null }));
    await invokeModelWithTools({ ...direct, toolMode: 'prompted' }, { role: 'worker', messages: [{ role: 'user', content: 'hi' }], tools, maxOutputTokens: 100 }, { fetcher });
    expect(sent(fetcher).url).toBe('https://api.anthropic.com/v1/messages');
    expect(sent(fetcher).body).not.toHaveProperty('tools');
    expect(sent(fetcher).body.system).toContain('<tool_call>');
    expect(anthropicRequestBody({ model: direct.model, messages: [{ role: 'user', content: 'hi' }], maxOutputTokens: 100, responseFormat: { type: 'json_object' } }).system).toContain('one valid JSON object');
  });

  it('rejects malformed tool replies instead of inventing an id or accepting an error payload', async () => {
    for (const body of [{ type: 'error', error: { type: 'api_error' } }, { type: 'message', content: [{ type: 'tool_use', name: 'web_search', input: {} }], stop_reason: 'tool_use' }]) {
      const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json(body));
      await expect(invokeModelWithTools(direct, { role: 'worker', messages: [{ role: 'user', content: 'hi' }], tools, maxOutputTokens: 100 }, { fetcher })).rejects.toMatchObject({ code: 'invalid_response' });
    }
  });

  it.each([['max_tokens', 'length'], ['refusal', 'content_filter'], ['pause_turn', 'pause_turn']])('preserves stop semantics for %s', async (reason, expected) => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(native({ content: [{ type: 'text', text: 'Partial answer' }], stop_reason: reason, usage: null }));
    const result = await invokeModel(direct, { role: 'worker', messages: [{ role: 'user', content: 'hi' }], maxOutputTokens: 100 }, { fetcher });
    expect(result.finishReason).toBe(expected);
  });
});
