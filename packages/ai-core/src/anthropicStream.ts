/** Native Messages SSE, including opaque thinking/signature blocks needed by the next tool turn. */
export class AnthropicStreamError extends Error {
  constructor(public readonly code: 'invalid_response' | 'unavailable' | 'rate_limit' | 'credentials' = 'invalid_response') {
    super('Invalid or interrupted Anthropic stream');
  }
}

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new AnthropicStreamError();
  return value as Record<string, unknown>;
}

export async function readAnthropicStream(response: Response, touch: () => void): Promise<unknown> {
  const reader = response.body?.getReader();
  if (!reader) throw new AnthropicStreamError();
  const decoder = new TextDecoder();
  let pending = '', data: string[] = [], bytes = 0, contentBytes = 0, stopped = false;
  let message: Record<string, unknown> | undefined;
  const blocks: Record<string, unknown>[] = [];
  const partialInputs = new Map<number, string>();
  const closed = new Set<number>();
  const fail = (): never => { throw new AnthropicStreamError(); };
  const dispatch = () => {
    if (!data.length) return;
    let event: Record<string, unknown>;
    try { event = object(JSON.parse(data.join('\n'))); } catch { return fail(); }
    data = [];
    if (event.type === 'error') {
      const kind = object(event.error).type;
      throw new AnthropicStreamError(kind === 'overloaded_error' || kind === 'api_error' ? 'unavailable' : kind === 'rate_limit_error' ? 'rate_limit' : kind === 'authentication_error' || kind === 'permission_error' ? 'credentials' : 'invalid_response');
    }
    if (event.type === 'message_start') {
      if (message) return fail();
      message = object(event.message);
      if (message.type !== 'message' || !Array.isArray(message.content) || message.content.length) return fail();
    } else if (event.type === 'content_block_start') {
      if (!message || event.index !== blocks.length || blocks.length >= 128) return fail();
      const block = { ...object(event.content_block) };
      contentBytes += JSON.stringify(block).length;
      blocks.push(block);
    } else if (event.type === 'content_block_delta') {
      const index = event.index;
      if (typeof index !== 'number' || !Number.isInteger(index) || !blocks[index] || closed.has(index)) return fail();
      const block = blocks[index], delta = object(event.delta);
      const fields: Record<string, string> = { text_delta: 'text', thinking_delta: 'thinking', signature_delta: 'signature' };
      const field = typeof delta.type === 'string' ? fields[delta.type] : undefined;
      if (field) {
        if (typeof delta[field] !== 'string') return fail();
        contentBytes += delta[field].length;
        block[field] = String(block[field] ?? '') + delta[field];
      } else if (delta.type === 'input_json_delta') {
        if (block.type !== 'tool_use' || typeof delta.partial_json !== 'string') return fail();
        contentBytes += delta.partial_json.length;
        partialInputs.set(index, (partialInputs.get(index) ?? '') + delta.partial_json);
      } else if (delta.type === 'citations_delta') {
        const citation = object(delta.citation);
        contentBytes += JSON.stringify(citation).length;
        block.citations = [...(Array.isArray(block.citations) ? block.citations : []), citation];
      }
    } else if (event.type === 'content_block_stop') {
      const index = event.index;
      if (typeof index !== 'number' || !Number.isInteger(index) || !blocks[index] || closed.has(index)) return fail();
      if (partialInputs.has(index)) {
        try { blocks[index].input = object(JSON.parse(partialInputs.get(index)!)); } catch { return fail(); }
        partialInputs.delete(index);
      }
      closed.add(index);
    } else if (event.type === 'message_delta') {
      if (!message) return fail();
      Object.assign(message, object(event.delta));
      if (event.usage) message.usage = { ...(message.usage ? object(message.usage) : {}), ...object(event.usage) };
    } else if (event.type === 'message_stop') {
      if (!message || closed.size !== blocks.length || typeof message.stop_reason !== 'string') return fail();
      stopped = true;
    }
    if (contentBytes > 512000) return fail();
  };
  try {
    while (!stopped) {
      const { done, value } = await reader.read();
      if (done) break;
      touch();
      bytes += value.byteLength;
      if (bytes > 16 * 1024 * 1024) return fail();
      pending += decoder.decode(value, { stream: true });
      let end: number;
      while (!stopped && (end = pending.indexOf('\n')) >= 0) {
        const line = pending.slice(0, end).replace(/\r$/, '');
        pending = pending.slice(end + 1);
        if (!line) dispatch();
        else if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''));
      }
    }
    if (!stopped) return fail(); // Never treat a disconnected stream as a completed answer.
    return { ...message, content: blocks };
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
