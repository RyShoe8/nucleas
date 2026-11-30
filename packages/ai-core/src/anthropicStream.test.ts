import { describe, expect, it, vi } from 'vitest';
import { readAnthropicStream } from './anthropicStream';
import { invokeModelWithTools, withCacheTally } from './gateway';

const start = { type: 'message_start', message: { type: 'message', model: 'claude-opus-5-5', content: [], stop_reason: null, usage: { input_tokens: 20, output_tokens: 1, cache_read_input_tokens: 1000, cache_creation_input_tokens: 100 } } };
const finish = [{ type: 'message_delta', delta: { stop_reason: 'tool_use' }, usage: { output_tokens: 25 } }, { type: 'message_stop' }];
const events = [start,
  { type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '', signature: '' } },
  { type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: 'private' } },
  { type: 'content_block_delta', index: 0, delta: { type: 'signature_delta', signature: 'signed' } },
  { type: 'content_block_stop', index: 0 },
  { type: 'content_block_start', index: 1, content_block: { type: 'text', text: '' } },
  { type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: 'Café ☕' } },
  { type: 'content_block_stop', index: 1 },
  { type: 'content_block_start', index: 2, content_block: { type: 'tool_use', id: 'c1', name: 'search', input: {} } },
  { type: 'content_block_delta', index: 2, delta: { type: 'input_json_delta', partial_json: '{"query":' } },
  { type: 'content_block_delta', index: 2, delta: { type: 'input_json_delta', partial_json: '"coffee"}' } },
  { type: 'content_block_stop', index: 2 },
  { type: 'ping' }, { type: 'future_event' }, ...finish];

function response(items: unknown[], chunkSize = 13) {
  const bytes = new TextEncoder().encode(items.map((event) => `event: ignored\r\ndata: ${JSON.stringify(event)}\r\n\r\n`).join(''));
  let offset = 0;
  const cancel = vi.fn();
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (offset >= bytes.length) { controller.close(); return; }
      controller.enqueue(bytes.slice(offset, offset + chunkSize));
      offset += chunkSize;
    }, cancel,
  });
  return { reply: new Response(body, { headers: { 'Content-Type': 'text/event-stream' } }), cancel };
}

describe('native Anthropic streaming', () => {
  it('assembles fragmented UTF-8, signed thinking and tool inputs with cumulative usage', async () => {
    const touch = vi.fn();
    const out = await readAnthropicStream(response(events, 1).reply, touch);
    expect(out).toMatchObject({
      content: [{ type: 'thinking', thinking: 'private', signature: 'signed' }, { type: 'text', text: 'Café ☕' }, { type: 'tool_use', id: 'c1', input: { query: 'coffee' } }],
      usage: { input_tokens: 20, output_tokens: 25, cache_read_input_tokens: 1000, cache_creation_input_tokens: 100 },
    });
    expect(touch).toHaveBeenCalled();
  });
  it('honors stream mode in the gateway and keeps cache accounting and tool continuation', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(response(events).reply);
    const { result, tally } = await withCacheTally(async (tally) => ({ tally, result: await invokeModelWithTools({ endpoint: 'https://api.anthropic.com/v1/chat/completions', protocol: 'openai-chat', bearerToken: 'test', model: 'claude-opus-5-5', stream: true }, {
      role: 'worker', messages: [{ role: 'user', content: 'hi' }], maxOutputTokens: 100,
      tools: [{ type: 'function', function: { name: 'search', description: 'search', parameters: { type: 'object' } } }],
    }, { fetcher }) }));
    expect(JSON.parse(String(fetcher.mock.calls[0][1]?.body))).toMatchObject({ stream: true });
    expect(result).toMatchObject({ content: 'Café ☕', inputTokens: 1120, outputTokens: 25, toolCalls: [{ id: 'c1', function: { name: 'search', arguments: '{"query":"coffee"}' } }] });
    expect(result.providerContinuation?.content).toContain('signed');
    expect(tally).toMatchObject({ readTokens: 1000, writeTokens: 100 });
  });
  it('fails closed on disconnection, malformed arguments or a provider error after partial output', async () => {
    await expect(readAnthropicStream(response(events.slice(0, -1)).reply, () => {})).rejects.toMatchObject({ code: 'invalid_response' });
    const malformed = structuredClone(events);
    malformed[10] = { type: 'content_block_delta', index: 2, delta: { type: 'input_json_delta', partial_json: 'broken' } };
    await expect(readAnthropicStream(response(malformed).reply, () => {})).rejects.toMatchObject({ code: 'invalid_response' });
    const overloaded = response([start, { type: 'error', error: { type: 'overloaded_error' } }], 1);
    await expect(readAnthropicStream(overloaded.reply, () => {})).rejects.toMatchObject({ code: 'unavailable' });
    expect(overloaded.cancel).toHaveBeenCalled();
  });
  it('bounds assembled output and rejects unterminated blocks', async () => {
    const big = response([start, { type: 'content_block_start', index: 0, content_block: { type: 'text', text: 'x'.repeat(512001) } }], 65536);
    await expect(readAnthropicStream(big.reply, () => {})).rejects.toMatchObject({ code: 'invalid_response' });
    await expect(readAnthropicStream(response([start, events[1], ...finish]).reply, () => {})).rejects.toMatchObject({ code: 'invalid_response' });
  });
});
