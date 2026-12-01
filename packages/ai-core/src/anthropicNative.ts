import type { ModelRequest, ModelToolRequest } from '@nucleas/ai-contracts';
import { toolCallSchema } from '@nucleas/ai-contracts';
import { z } from 'zod';

/**
 * Claude through the Anthropic API directly, in Anthropic's own Messages format (POST /v1/messages).
 *
 * Nucleas uses OpenAI-shaped internal messages. Anthropic's OpenAI-compatible endpoint answers the same
 * requests but does not support prompt caching, so for a direct Anthropic key the gateway translates the request
 * here, calls the native endpoint, and translates the reply back into the chat-completions shape the rest of the
 * gateway already reads. Nothing else changes: same model, same messages, same tools, same defaults.
 */

export const ANTHROPIC_VERSION = '2026-10-21';

/** True for a model profile pointed at Anthropic's own API (its OpenAI-compatible URL is what profiles store). */
export function isAnthropicDirect(endpoint: URL): boolean {
  return endpoint.hostname.toLowerCase() === 'api.anthropic.com';
}

export function anthropicMessagesUrl(endpoint: URL): URL {
  return new URL('/v1/messages', endpoint.origin);
}

export function anthropicHeaders(apiKey: string): Record<string, string> {
  return { 'Content-Type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': ANTHROPIC_VERSION };
}

type ChatMessage = ModelToolRequest['messages'][number] | ModelRequest['messages'][number];
type NativeMessage = { role: 'user' | 'assistant'; content: Record<string, unknown>[] };

function toolInput(args: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(args || '{}') as unknown;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : { value: parsed };
  } catch {
    return { raw: args };
  }
}

/**
 * Chat-completions messages as Anthropic messages: system messages become the top-level system prompt (as the
 * compatibility endpoint does), assistant tool calls become tool_use blocks, tool results become tool_result blocks in
 * a user turn, and consecutive same-role turns are merged. Empty text is left out because the API rejects it.
 */
export function toAnthropicMessages(messages: ChatMessage[], model?: string): { system: string; messages: NativeMessage[] } {
  const system: string[] = [];
  const out: NativeMessage[] = [];
  const push = (role: NativeMessage['role'], blocks: Record<string, unknown>[]) => {
    if (!blocks.length) return;
    const last = out[out.length - 1];
    if (last?.role === role) {
      // Tool results must come first in a user turn.
      last.content = role === 'user' ? [...last.content.filter((b) => b.type === 'tool_result'), ...blocks.filter((b) => b.type === 'tool_result'), ...last.content.filter((b) => b.type !== 'tool_result'), ...blocks.filter((b) => b.type !== 'tool_result')] : [...last.content, ...blocks];
    } else out.push({ role, content: blocks });
  };
  for (const message of messages) {
    const text = (message.content ?? '').trim() ? (message.content ?? '') : '';
    if (message.role === 'system') {
      if (text) system.push(text);
    } else if (message.role === 'assistant') {
      const continuation = 'providerContinuation' in message ? message.providerContinuation : undefined;
      if (continuation && continuation.model === model) {
        const blocks = z.array(z.record(z.unknown())).max(128).parse(JSON.parse(continuation.content));
        push('assistant', blocks);
        continue;
      }
      const calls = 'tool_calls' in message ? message.tool_calls ?? [] : [];
      push('assistant', [
        ...(text ? [{ type: 'text' as const, text }] : []),
        ...calls.map((call) => ({ type: 'tool_use' as const, id: call.id, name: call.function.name, input: toolInput(call.function.arguments) })),
      ]);
    } else if (message.role === 'tool') {
      const id = 'tool_call_id' in message ? message.tool_call_id : undefined;
      if (id) push('user', [{ type: 'tool_result', tool_use_id: id, content: text || '(no output)' }]);
    } else if (text) {
      push('user', [{ type: 'text', text }]);
    }
  }
  return { system: system.join('\n'), messages: out };
}

export function anthropicRequestBody(input: {
  model: string;
  messages: ChatMessage[];
  maxOutputTokens: number;
  tools?: ModelToolRequest['tools'];
  responseFormat?: ModelRequest['responseFormat'];
  images?: string[];
  cache?: boolean;
  stream?: boolean;
}): Record<string, unknown> {
  const converted = toAnthropicMessages(input.messages, input.model);
  if(input.images?.length){const last=converted.messages.at(-1);if(last?.role==='user')for(const image of input.images){const match=/^data:(image\/(?:jpeg|png|webp));base64,(.+)$/.exec(image);if(match)last.content.push({type:'image',source:{type:'base64',media_type:match[1],data:match[2]}});}}
  // Anthropic has no unconstrained JSON-object response mode. Preserve its intent
  // in the prompt; an explicit schema uses constrained decoding below.
  if (input.responseFormat?.type === 'json_object') converted.system += '\nReturn exactly one valid JSON object, with no Markdown fences or surrounding text.';
  const format = input.responseFormat?.type === 'json_schema' ? { output_config: { format: { type: 'json_schema', schema: input.responseFormat.schema } } } : {};
  return {
    model: input.model,
    max_tokens: input.maxOutputTokens,
    ...(converted.system ? { system: converted.system } : {}),
    messages: converted.messages,
    ...(input.tools?.length
      ? { tools: input.tools.map((t) => ({ name: t.function.name, description: t.function.description, input_schema: { type: 'object', ...(t.function.parameters as Record<string, unknown>) } })) }
      : {}),
    ...format,
    // Automatic caching: the API places the breakpoint on the last cacheable block and moves it as the conversation grows.
    ...(input.cache ? { cache_control: { type: 'ephemeral' } } : {}),
    ...(input.stream ? { stream: true } : {}),
  };
}

const nativeResponseSchema = z.object({
  type: z.literal('message'),
  model: z.string().optional(),
  content: z.array(z.object({ type: z.string() }).passthrough()).max(128),
  stop_reason: z.string().nullable(),
  usage: z.unknown(),
});

const nativeToolSchema = z.object({ id: z.string().min(1), name: z.string().min(1), input: z.record(z.unknown()) });

const FINISH: Record<string, string> = { end_turn: 'stop', stop_sequence: 'stop', tool_use: 'tool_calls', max_tokens: 'length', refusal: 'content_filter' };

/** A native reply in the chat-completions shape; usage stays native (input, output and cache tokens), which the usage readers understand. */
export function fromAnthropicResponse(body: unknown, requestedModel?: string): unknown {
  const reply = nativeResponseSchema.parse(body);
  const blocks = reply.content;
  const text = blocks.filter((b) => b.type === 'text').map((b) => z.string().parse(b.text)).join('');
  const calls = blocks
    .filter((b) => b.type === 'tool_use')
    .map((b) => {
      const call = nativeToolSchema.parse(b);
      return { id: call.id, type: 'function', function: { name: call.name, arguments: JSON.stringify(call.input) } };
    });
  // Never drop a call from a signed assistant turn: Anthropic expects a result for every tool_use.
  z.array(toolCallSchema).max(8).parse(calls);
  return {
    ...(reply.model ? { model: reply.model } : {}),
    choices: [{
      message: { content: text || null, ...(calls.length ? { tool_calls: calls } : {}) },
      finish_reason: reply.stop_reason ? FINISH[reply.stop_reason] ?? reply.stop_reason : null,
    }],
    usage: reply.usage ?? null,
    ...(calls.length && requestedModel ? { providerContinuation: { provider: 'anthropic', model: requestedModel, content: JSON.stringify(blocks) } } : {}),
  };
}
