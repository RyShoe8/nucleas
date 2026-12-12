import { AsyncLocalStorage } from 'node:async_hooks';
import { readCacheUsage, readTokenUsage } from '../../ai-contracts/src/tokenUsage';

/** Prompt-cache tokens the calls made inside one scope used, so the caller can price and record them. */
export interface AnthropicCallUsage {
  model: string;
  inputTokens: number | null;
  outputTokens: number | null;
  readTokens: number;
  writeTokens: number;
}
export interface ModelCallReceipt {
  requestedModel: string; endpointHost: string; startedAt: string;
  httpStatus?: number; requestId?: string; responseId?: string; reportedModel?: string;
  inputTokens?: number | null; outputTokens?: number | null;
  cacheReadTokens?: number; cacheWriteTokens?: number;
  state: 'attempted' | 'transport_error' | 'http_error' | 'response_received' | 'validated';
}
export interface CacheTally { calls?: ModelCallReceipt[]; readTokens: number; writeTokens: number; anthropicCalls?: AnthropicCallUsage[] }
const cacheTallies = new AsyncLocalStorage<CacheTally>();

/** Runs work with a fresh tally of the prompt-cache tokens its model calls report. */
export function withCacheTally<T>(work: (tally: CacheTally) => Promise<T>): Promise<T> {
  const tally: CacheTally = { readTokens: 0, writeTokens: 0 };
  return cacheTallies.run(tally, () => work(tally));
}

const responseReceipts = new WeakMap<Response, ModelCallReceipt>();
const receiptText = (value: unknown): string | undefined => typeof value === 'string' && /^[a-zA-Z0-9_./:@+ -]{1,200}$/.test(value) ? value : undefined;
/** Transport metadata only: never store headers, credentials, prompts or response text. */
export function tracedFetch(config: GatewayConfiguration, fetcher: typeof fetch): typeof fetch {
  return async (url, init) => {
    const tally = cacheTallies.getStore();
    const receipt: ModelCallReceipt = { requestedModel: config.model, endpointHost: new URL(String(url)).hostname,
      startedAt: new Date().toISOString(), state: 'attempted' };
    if (tally) (tally.calls ??= []).push(receipt);
    try {
      const response = await fetcher(url, init);
      receipt.httpStatus = response.status;
      receipt.requestId = receiptText(response.headers.get('x-request-id') ?? response.headers.get('request-id'));
      receipt.state = response.ok ? 'response_received' : 'http_error';
      responseReceipts.set(response, receipt);
      return response;
    } catch (error) { receipt.state = 'transport_error'; throw error; }
  };
}
export function recordResponseIdentity(response: Response, body: unknown): void {
  const receipt = responseReceipts.get(response);
  if (!receipt || !body || typeof body !== 'object') return;
  const object = body as Record<string, unknown>;
  receipt.reportedModel = receiptText(object.model);
  receipt.responseId = receiptText(object.id);
  Object.assign(receipt, readTokenUsage(body), readCacheUsage(body));
}
export function markValidated(response: Response): void {
  const receipt = responseReceipts.get(response);
  if (receipt) receipt.state = 'validated';
}

function tallyCache(body: unknown, config: GatewayConfiguration): void {
  const tally = cacheTallies.getStore();
  if (!tally) return;
  const usage = readCacheUsage(body);
  tally.readTokens += usage.cacheReadTokens;
  tally.writeTokens += usage.cacheWriteTokens;
  if (isAnthropicDirect(new URL(config.endpoint))) {
    (tally.anthropicCalls ??= []).push({ model: config.model, ...readTokenUsage(body), readTokens: usage.cacheReadTokens, writeTokens: usage.cacheWriteTokens });
  }
}
export { readTokenUsage } from '../../ai-contracts/src/tokenUsage';
import {
  modelRequestSchema,
  modelToolRequestSchema,
  toolCallSchema,
  providerContinuationSchema,
  type ModelRequest,
  type ModelResult,
  type ModelToolRequest,
  type ModelToolResult,
  type ToolCall,
  fitToolDescription,
} from '@nucleas/ai-contracts';
import { z } from 'zod';
import { toolCallsFromText } from '@nucleas/ai-contracts';
import { anthropicHeaders, anthropicMessagesUrl, anthropicRequestBody, fromAnthropicResponse, isAnthropicDirect } from './anthropicNative';
import { AnthropicStreamError, readAnthropicStream } from './anthropicStream';

export { toolCallsFromText };

export type GatewayErrorDetails = {
  kind: string;
  httpStatus?: number;
  finishReason?: string | null;
  contentChars?: number;
  hasToolCalls?: boolean;
  hasReasoning?: boolean;
  /** The provider's own short error message (secrets stripped), e.g. "Insufficient credits". */
  providerMessage?: string;
  /** The provider's machine-readable reason (error.metadata.reason), e.g. OrcaRouter's "err_free_rate". */
  providerReason?: string;
  /** Seconds the provider says to wait (error.metadata.retry_after_seconds or the Retry-After header). */
  retryAfterSeconds?: number;
  /** Schema locations/codes only; never includes response values or source text. */
  validationIssues?: string;
};

export class GatewayError extends Error {
  readonly details?: GatewayErrorDetails;

  constructor(
    public readonly code:
      | 'configuration'
      | 'credentials'
      | 'rate_limit'
      | 'unavailable'
      | 'invalid_response'
      | 'cancelled',
    details?: GatewayErrorDetails
  ) {
    super(`Model gateway: ${code}`);
    this.details = details;
  }
}

export type GatewayConfiguration = {
  fetcher?: typeof fetch;
  endpoint: string;
  bearerToken: string;
  model: string;
  protocol: 'openai-chat';
  timeoutMs?: number;
  /**
   * How this model takes tools. native: the provider's tools parameter. prompted: Nucleas describes
   * the tools in the prompt and reads <tool_call> blocks back, for hosts whose chat template drops
   * tools (measured by the free model checks).
   */
  toolMode?: 'native' | 'prompted';
  /**
   * The host caches prompts when asked (Claude through OpenRouter, or Anthropic's own API, which the gateway then
   * calls in its native format). Tool loops resend the whole conversation every round, so later rounds read it back
   * at a fraction of the input price.
   */
  promptCache?: boolean;
  /**
   * Ask the host for a server-sent-events stream and assemble it locally. Bytes keep arriving, so a
   * reverse proxy's read timeout (nginx's default is 60s) doesn't cut off a slow reasoning model, and
   * `timeoutMs` becomes an idle timeout (no bytes for that long) with a hard cap of STREAM_MAX_MS.
   */
  stream?: boolean;
};

/** Hard cap on one streamed call, however steadily it produces bytes. */
export const STREAM_MAX_MS = 200_000;

type ToolMessage = ModelToolRequest['messages'][number];

/**
 * Messages for prompted tool mode: the tool list goes into the system prompt, earlier tool calls
 * become <tool_call> text and tool results become user turns, and consecutive same-role turns are
 * merged (some chat templates require user/assistant to alternate).
 */
export function promptedToolMessages(messages: ToolMessage[], tools: ModelToolRequest['tools']): { role: 'system' | 'user' | 'assistant'; content: string }[] {
  const guide = [
    'You can call tools. To call one, reply with only this block (one block per call):',
    '<tool_call>',
    '{"name": "tool_name", "arguments": {"argument": "value"}}',
    '</tool_call>',
    'Tool results come back in <tool_response> blocks. Use them, call more tools if needed, and when you have what you need answer normally with no <tool_call> block. Never invent tool results.',
    '',
    'Tools:',
    ...tools.map((t) => `- ${t.function.name}: ${t.function.description}\n  arguments (JSON Schema): ${JSON.stringify(t.function.parameters)}`),
  ].join('\n');
  const names = new Map<string, string>();
  const converted: { role: 'system' | 'user' | 'assistant'; content: string }[] = [];
  for (const m of messages) {
    if (m.role === 'assistant') {
      for (const call of m.tool_calls ?? []) names.set(call.id, call.function.name);
      const calls = (m.tool_calls ?? []).map((c) => `<tool_call>\n${JSON.stringify({ name: c.function.name, arguments: safeJson(c.function.arguments) })}\n</tool_call>`);
      converted.push({ role: 'assistant', content: [m.content ?? '', ...calls].filter(Boolean).join('\n') });
    } else if (m.role === 'tool') {
      const name = (m.tool_call_id && names.get(m.tool_call_id)) || 'tool';
      converted.push({ role: 'user', content: `<tool_response name="${name}">\n${m.content ?? ''}\n</tool_response>` });
    } else {
      converted.push({ role: m.role, content: m.content ?? '' });
    }
  }
  const systemIndex = converted.findIndex((m) => m.role === 'system');
  if (systemIndex >= 0) converted[systemIndex] = { role: 'system', content: `${converted[systemIndex].content}\n\n${guide}` };
  else converted.unshift({ role: 'system', content: guide });
  const merged: typeof converted = [];
  for (const m of converted) {
    const last = merged[merged.length - 1];
    if (last && last.role === m.role && m.role !== 'system') last.content = `${last.content}\n\n${m.content}`;
    else merged.push({ ...m });
  }
  return merged;
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text || '{}');
  } catch {
    return text;
  }
}

const responseSchema = z.object({
  model: z.string().optional(),
  providerContinuation: providerContinuationSchema.optional(),
  choices: z
    .array(
      z.object({
        message: z.object({
          content: z.string().max(128000).nullable().optional(),
          reasoning_content: z.string().max(128000).nullable().optional(),
          tool_calls: z.array(z.unknown()).optional(),
        }),
        finish_reason: z.string().nullable().optional(),
      })
    )
    .min(1),
  usage: z.unknown(),
  usageMetadata: z.unknown(),
  x_groq: z.unknown(),
  prompt_eval_count: z.unknown(),
  eval_count: z.unknown(),
});

const imageResponseSchema = z.object({
  data: z
    .array(
      z.object({
        b64_json: z.string().max(8_000_000).optional(),
        url: z.string().url().max(4000).optional(),
      })
    )
    .min(1)
    .max(4),
});

export function validateGatewayConfiguration(config: GatewayConfiguration): URL {
  let endpoint: URL;
  try {
    endpoint = new URL(config.endpoint);
  } catch {
    throw new GatewayError('configuration');
  }
  if (
    endpoint.protocol !== 'https:' ||
    endpoint.username ||
    endpoint.password ||
    endpoint.search ||
    endpoint.hash ||
    !config.bearerToken.trim() ||
    /[\r\n]/.test(config.bearerToken) ||
    !config.model.trim() ||
    config.protocol !== 'openai-chat' ||
    (config.timeoutMs !== undefined &&
      (!Number.isInteger(config.timeoutMs) || config.timeoutMs < 1 || config.timeoutMs > 120000))
  ) {
    throw new GatewayError('configuration');
  }
  return endpoint;
}

/** Strip provider prefixes (e.g. openai/o4-mini → o4-mini). */
function modelIdBase(model: string): string {
  const slash = model.lastIndexOf('/');
  return (slash >= 0 ? model.slice(slash + 1) : model).trim().toLowerCase();
}

/**
 * o-series and GPT-5/6 reject `max_tokens` on Chat Completions; they require
 * `max_completion_tokens` (which also covers reasoning tokens).
 */
export function usesMaxCompletionTokens(model: string): boolean {
  const id = modelIdBase(model);
  return /^o[1-9]/.test(id) || /^gpt-[56]/.test(id);
}

/** Token-limit fields for an OpenAI-compatible chat completions body. */
export function completionLimitBody(
  model: string,
  maxOutputTokens: number
): { max_completion_tokens: number } | { max_tokens: number } {
  return usesMaxCompletionTokens(model)
    ? { max_completion_tokens: maxOutputTokens }
    : { max_tokens: maxOutputTokens };
}

/** Models that refused `none`, mapped to the effort they accept, so later calls start with the right value. */
const learnedReasoningEffort = new Map<string, string>();

/**
 * GPT-5/6 series defaults to reasoning; OpenAI /v1/chat/completions requires
 * `reasoning_effort: 'none'` when function tools are provided. Some models (the "pro" tiers) do not
 * accept `none`; for those the gateway learns a supported value from the error and uses it from then on.
 */
export function toolCallReasoningBody(model: string): { reasoning_effort: string } | Record<string, never> {
  const id = modelIdBase(model);
  if (!/^gpt-[56]/.test(id)) return {};
  return { reasoning_effort: learnedReasoningEffort.get(id) ?? 'none' };
}

/**
 * The efforts a model accepts, read from OpenAI's 400 ("Unsupported value: 'reasoning_effort' does not
 * support 'none' with this model. Supported values are: 'low', 'medium', 'high', and 'xhigh'."), or null
 * when the error is about something else.
 */
export function supportedReasoningEfforts(errorBody: string): string[] | null {
  if (!/reasoning_effort/.test(errorBody) || !/does not support/i.test(errorBody)) return null;
  const list = /Supported values are:\s*([^"]*)/i.exec(errorBody)?.[1] ?? '';
  const values = [...list.matchAll(/'([a-z]+)'/g)].map((m) => m[1]);
  return values.length ? values : null;
}

/** The cheapest accepted effort: faster and less costly, and enough for a tool-driven step. */
function pickReasoningEffort(supported: string[]): string {
  return ['minimal', 'low', 'medium', 'high', 'xhigh'].find((e) => supported.includes(e)) ?? supported[0]!;
}

/** Derive OpenAI-compatible images generations URL from a chat-completions endpoint. */
export function imagesUrlFromChatEndpoint(endpoint: string): URL {
  const url = validateGatewayConfiguration({
    endpoint,
    bearerToken: 'x',
    model: 'x',
    protocol: 'openai-chat',
  });
  let path = url.pathname.replace(/\/+$/, '') || '';
  if (path.endsWith('/chat/completions')) {
    path = `${path.slice(0, -'/chat/completions'.length)}/images/generations`;
  } else if (path.endsWith('/completions')) {
    path = `${path.slice(0, -'/completions'.length)}/images/generations`;
  } else if (path.endsWith('/v1')) {
    path = `${path}/images/generations`;
  } else if (!path || path === '/') {
    path = '/v1/images/generations';
  } else {
    path = `${path}/images/generations`;
  }
  url.pathname = path;
  return url;
}

async function readBoundedJson(response: Response, maxBytes: number): Promise<unknown> {
  const reader = response.body?.getReader();
  if (!reader) throw new GatewayError('invalid_response');
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        await reader.cancel();
        throw new GatewayError('invalid_response');
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw new GatewayError('invalid_response');
  }
}

/** Raw event bytes we will read from one stream. Each token is a ~250-byte JSON event, so this is far above the text limit. */
const STREAM_MAX_RAW_BYTES = 16 * 1024 * 1024;

/**
 * Reads an OpenAI-compatible chat-completions event stream and returns the same object a non-streaming
 * call would have, so the normal response parsing applies unchanged. `maxTextChars` bounds the assembled
 * answer (content + reasoning + tool arguments), not the event framing around it.
 */
export async function readStreamedCompletion(response: Response, maxTextChars: number, onActivity: () => void = () => {}): Promise<unknown> {
  const reader = response.body?.getReader();
  if (!reader) throw new GatewayError('invalid_response');
  const decoder = new TextDecoder();
  let pending = '';
  let size = 0;
  let model: string | undefined;
  let responseId: string | undefined;
  let content = '';
  let reasoning = '';
  let finishReason: string | null = null;
  let promptTokens: number | null = null;
  let completionTokens: number | null = null;
  const calls: { id?: string; name: string; args: string }[] = [];

  const handle = (payload: string): boolean => {
    if (payload === '[DONE]') return true;
    let event: {
      id?: string; model?: string; usage?: unknown; error?: unknown;
      choices?: { delta?: { content?: string | null; reasoning_content?: string | null; reasoning?: string | null; tool_calls?: { index?: number; id?: string; function?: { name?: string; arguments?: string } }[] }; finish_reason?: string | null }[];
    };
    try { event = JSON.parse(payload); } catch { return false; }
    if (event.error) throw new GatewayError('unavailable', { kind: 'stream_error' });
    if (typeof event.model === 'string') model = event.model;
    if (typeof event.id === 'string') responseId = event.id;
    const usage = readTokenUsage(event);
    promptTokens = usage.inputTokens ?? promptTokens;
    completionTokens = usage.outputTokens ?? completionTokens;
    for (const choice of event.choices?.slice(0, 1) ?? []) {
      const delta = choice.delta;
      if (delta?.content) content += delta.content;
      const thought = delta?.reasoning_content ?? delta?.reasoning;
      if (thought) reasoning += thought;
      if (content.length + reasoning.length > maxTextChars) throw new GatewayError('invalid_response', { kind: 'too_large' });
      for (const part of delta?.tool_calls ?? []) {
        const index = part.index ?? 0;
        const call = (calls[index] ??= { name: '', args: '' });
        if (part.id) call.id = part.id;
        if (part.function?.name) call.name += part.function.name;
        if (part.function?.arguments) call.args += part.function.arguments;
      }
      if (choice.finish_reason) finishReason = choice.finish_reason;
    }
    return false;
  };

  try {
    let finished = false;
    while (!finished) {
      const { done, value } = await reader.read();
      if (done) break;
      onActivity();
      size += value.byteLength;
      if (size > STREAM_MAX_RAW_BYTES) {
        await reader.cancel();
        throw new GatewayError('invalid_response', { kind: 'too_large' });
      }
      pending += decoder.decode(value, { stream: true });
      let newline: number;
      while (!finished && (newline = pending.indexOf('\n')) >= 0) {
        const line = pending.slice(0, newline).replace(/\r$/, '');
        pending = pending.slice(newline + 1);
        if (line.startsWith('data:')) finished = handle(line.slice(5).trim());
      }
    }
    if (!finished && pending.startsWith('data:')) handle(pending.slice(5).trim());
  } catch (error) {
    await reader.cancel().catch(() => {});
    throw error;
  } finally {
    reader.releaseLock();
  }
  return {
    ...(model ? { model } : {}),
    ...(responseId ? { id: responseId } : {}),
    choices: [{
      message: {
        content: content || null,
        reasoning_content: reasoning || null,
        ...(calls.length ? { tool_calls: calls.filter(Boolean).map((c) => ({ ...(c.id ? { id: c.id } : {}), type: 'function', function: { name: c.name, arguments: c.args } })) } : {}),
      },
      finish_reason: finishReason,
    }],
    usage: { prompt_tokens: promptTokens, completion_tokens: completionTokens },
  };
}

/** Provider tool_calls; extra fields (index, etc.) are dropped and object arguments are re-serialized. */
function parseToolCalls(raw: unknown[] | undefined): ToolCall[] {
  if (!raw?.length) return [];
  const calls: ToolCall[] = [];
  raw.slice(0, 8).forEach((item, i) => {
    const call = item as { id?: unknown; function?: { name?: unknown; arguments?: unknown } } | null;
    const args = call?.function?.arguments;
    const parsed = toolCallSchema.safeParse({
      id: typeof call?.id === 'string' && call.id ? call.id : `call_${i}`,
      type: 'function',
      function: { name: call?.function?.name, arguments: typeof args === 'string' ? args : JSON.stringify(args ?? {}) },
    });
    if (parsed.success) calls.push(parsed.data);
  });
  return calls;
}


function parseOrInvalidResponse<T>(parse: () => T, kind: 'schema' | 'request_schema' = 'schema'): T {
  try {
    return parse();
  } catch (error) {
    const validationIssues = error instanceof z.ZodError
      ? error.issues.slice(0, 4).map(issue => `${issue.path.join('.') || (kind === 'schema' ? 'response' : 'request')} (${issue.code})`).join('; ').slice(0, 300)
      : undefined;
    throw new GatewayError('invalid_response', { kind, validationIssues });
  }
}

/**
 * Trims every tool description to the contract limit before validation. Descriptions can be
 * assembled from data (company names, capability text), and one long description must not
 * reject the whole request before it reaches the provider.
 */
export function fitToolRequest(request: ModelToolRequest): ModelToolRequest {
  if (!Array.isArray(request?.tools)) return request;
  return {
    ...request,
    tools: request.tools.map((tool) => {
      const description = tool?.function?.description;
      if (typeof description !== 'string') return tool;
      const fitted = fitToolDescription(description);
      return fitted === description ? tool : { ...tool, function: { ...tool.function, description: fitted } };
    }),
  };
}

/** Strip common thinking wrappers; keep remaining visible text. */
export function stripThinkTags(text: string): string {
  return text.replace(/<think>[\s\S]*?<\/think>/gi, '').replace(/<\|channel>[\s\S]*?<channel\|>/gi, '').trim();
}

/** Prefer message content; fall back to reasoning_content for Qwen-style hosts. */
export function visibleAssistantText(message: {
  content?: string | null;
  reasoning_content?: string | null;
}): { text: string; hasReasoning: boolean } {
  const rawContent = message.content?.trim() ?? '';
  const rawReasoning = message.reasoning_content?.trim() ?? '';
  if (rawContent) {
    const stripped = stripThinkTags(rawContent);
    return { text: stripped || rawContent, hasReasoning: Boolean(rawReasoning) };
  }
  if (rawReasoning) {
    const stripped = stripThinkTags(rawReasoning);
    return { text: stripped || rawReasoning, hasReasoning: true };
  }
  return { text: '', hasReasoning: false };
}

/** Anything that looks like a key or token, so a provider message never echoes one back. */
const SECRETISH = /(sk|pk|rk|or|gsk|key|tok)[-_][A-Za-z0-9_-]{8,}|[A-Za-z0-9_-]{32,}/g;

export function sanitizeProviderMessage(raw: string, secrets: string[] = []): string | undefined {
  let text = raw.trim();
  try {
    const body = JSON.parse(text) as { error?: { message?: unknown } | string; message?: unknown; detail?: unknown };
    const candidate = typeof body.error === 'object' && body.error ? body.error.message : body.error ?? body.message ?? body.detail;
    if (typeof candidate === 'string') text = candidate;
  } catch {
    // Not JSON: use the text as is.
  }
  for (const secret of secrets) if (secret.length >= 4) text = text.split(secret).join('[redacted]');
  const clean = text.replace(/<[^>]*>/g, ' ').replace(SECRETISH, '[redacted]').replace(/\s+/g, ' ').trim();
  return clean ? clean.slice(0, 200) : undefined;
}

/** Reason and wait time from an error body such as OrcaRouter's {"error":{"metadata":{"reason","retry_after_seconds"}}}. */
export function providerErrorMetadata(raw: string, retryAfterHeader?: string | null): { providerReason?: string; retryAfterSeconds?: number } {
  const out: { providerReason?: string; retryAfterSeconds?: number } = {};
  try {
    const parsed = JSON.parse(raw);
    const error = Array.isArray(parsed) ? parsed[0]?.error : parsed?.error;
    const meta = error?.metadata;
    if (Array.isArray(error?.details)) {
      for (const detail of error.details) {
        if (detail?.['@type'] !== 'type.googleapis.com/google.rpc.RetryInfo' || typeof detail.retryDelay !== 'string') continue;
        if (/^\d+(?:\.\d+)?s$/.test(detail.retryDelay)) out.retryAfterSeconds = Math.ceil(parseFloat(detail.retryDelay));
      }
    }
    if (typeof meta?.reason === 'string' && /^[a-z0-9_]{1,64}$/i.test(meta.reason)) out.providerReason = meta.reason;
    if (typeof meta?.retry_after_seconds === 'number' && meta.retry_after_seconds >= 0) out.retryAfterSeconds = meta.retry_after_seconds;
  } catch {
    // Not JSON.
  }
  if (retryAfterHeader) {
    const value = retryAfterHeader.trim();
    const seconds = /^\d+$/.test(value) ? Number(value) : Math.ceil((Date.parse(value) - Date.now()) / 1000);
    if (Number.isFinite(seconds) && seconds >= 0) out.retryAfterSeconds = Math.max(out.retryAfterSeconds ?? 0, seconds);
  }
  return out;
}

async function httpGatewayError(response: Response, bearerToken: string): Promise<GatewayError> {
  const status = response.status;
  const raw = await response.text().then((t) => t.slice(0, 4000)).catch(() => '');
  const providerMessage = sanitizeProviderMessage(raw, [bearerToken]);
  const details = { kind: 'http', httpStatus: status, ...(providerMessage ? { providerMessage } : {}), ...providerErrorMetadata(raw, response.headers.get('retry-after')) };
  if (status === 401 || status === 403) return new GatewayError('credentials', details);
  if (status === 429) return new GatewayError('rate_limit', details);
  return new GatewayError('unavailable', details);
}

/** OpenAI-compatible response_format (vLLM turns json_schema into guided decoding). */
export function responseFormatBody(format: ModelRequest['responseFormat']): Record<string, unknown> {
  if (!format) return {};
  if (format.type === 'json_object') return { response_format: { type: 'json_object' } };
  return { response_format: { type: 'json_schema', json_schema: { name: format.name, schema: format.schema, strict: true } } };
}

/**
 * Cancels the request after `idleMs` without activity (streaming) or a fixed `idleMs` (otherwise).
 * Streams also get a hard cap so a model that trickles forever still ends.
 */
function callTimer(config: GatewayConfiguration, cancel: () => void): { touch: () => void; clear: () => void } {
  const idleMs = config.timeoutMs ?? 60000;
  let idle = setTimeout(cancel, idleMs);
  const hard = config.stream ? setTimeout(cancel, STREAM_MAX_MS) : undefined;
  return {
    touch: () => { if (config.stream) { clearTimeout(idle); idle = setTimeout(cancel, idleMs); } },
    clear: () => { clearTimeout(idle); if (hard) clearTimeout(hard); },
  };
}

/** Body fields for the response mode; streaming also asks for token usage in the final event. */
function streamBody(config: GatewayConfiguration): Record<string, unknown> {
  return config.stream ? { stream: true, stream_options: { include_usage: true } } : { stream: false };
}

async function readCompletion(response: Response, config: GatewayConfiguration, native: boolean, touch: () => void) {
  let body: unknown;
  try {
    body = config.stream
      ? native ? await readAnthropicStream(response, touch) : await readStreamedCompletion(response, 512000, touch)
      : await readBoundedJson(response, 512000);
  } catch (error) {
    if (error instanceof AnthropicStreamError) throw new GatewayError(error.code, { kind: 'anthropic_stream' });
    throw error;
  }
  recordResponseIdentity(response, body);
  return parseOrInvalidResponse(() => responseSchema.parse(native ? fromAnthropicResponse(body, config.model) : body));
}

/** Called only by a server-side, budget-authorized dispatcher; never directly by a browser route. */
export async function invokeModel(
  config: GatewayConfiguration,
  request: ModelRequest,
  options: { signal?: AbortSignal; fetcher?: typeof fetch } = {}
): Promise<ModelResult> {
  const endpoint = validateGatewayConfiguration(config);
  const input = parseOrInvalidResponse(() => modelRequestSchema.parse(request), 'request_schema');
  const fetcher = tracedFetch(config, options.fetcher ?? config.fetcher ?? fetch);
  const controller = new AbortController();
  const cancel = () => controller.abort();
  if (options.signal?.aborted) throw new GatewayError('cancelled');
  options.signal?.addEventListener('abort', cancel, { once: true });
  const timer = callTimer(config, cancel);
  const started = Date.now();
  try {
    // Anthropic's own API in its native format (same request, but with caching available); every other host as before.
    const native = isAnthropicDirect(endpoint);
    const response = await fetcher(native ? anthropicMessagesUrl(endpoint) : endpoint, {
      method: 'POST',
      redirect: 'error',
      cache: 'no-store',
      signal: controller.signal,
      headers: native ? anthropicHeaders(config.bearerToken) : { 'Content-Type': 'application/json', Authorization: `Bearer ${config.bearerToken}` },
      body: JSON.stringify(native
        ? anthropicRequestBody({ model: config.model, messages: input.messages, images:input.images, maxOutputTokens: input.maxOutputTokens, responseFormat: input.responseFormat, stream: config.stream })
        : {
            model: config.model,
            messages: input.messages.map((m,i)=>input.images?.length&&i===input.messages.length-1&&m.role==='user'?{...m,content:[{type:'text',text:m.content},...input.images.map(url=>({type:'image_url',image_url:{url}}))]}:m),
            ...completionLimitBody(config.model, input.maxOutputTokens),
            ...responseFormatBody(input.responseFormat),
            ...streamBody(config),
          }),
    });
    if (!response.ok) {
      throw await httpGatewayError(response, config.bearerToken);
    }
    const parsed = await readCompletion(response, config, native, timer.touch);
    tallyCache(parsed, config);
    const choice = parsed.choices[0]!;
    const visible = visibleAssistantText(choice.message);
    // Plain chat: accept truncated replies when there is visible text. Ignore unexpected
    // tool_calls when content exists (local hosts often emit them without a tools request).
    if (!visible.text) {
      throw new GatewayError('invalid_response', {
        kind: 'empty_content',
        finishReason: choice.finish_reason ?? null,
        contentChars: 0,
        hasToolCalls: Boolean(choice.message.tool_calls?.length),
        hasReasoning: visible.hasReasoning,
      });
    }
    markValidated(response);
    return {
      content: visible.text,
      model: config.model,
      ...readTokenUsage(parsed),
      latencyMs: Date.now() - started,
      finishReason: choice.finish_reason ?? null,
    };
  } catch (error) {
    if (error instanceof GatewayError) throw error;
    if (options.signal?.aborted) throw new GatewayError('cancelled', { kind: 'cancelled' });
    throw new GatewayError('unavailable', { kind: controller.signal.aborted ? 'timeout' : 'transport' });
  } finally {
    timer.clear();
    options.signal?.removeEventListener('abort', cancel);
  }
}

/** Models OpenAI will only run function tools for through /v1/responses (chat completions refuses tools with a reasoning effort). */
const responsesOnlyModels = new Set<string>();

/** True for OpenAI's refusal to combine function tools with a reasoning effort on /v1/chat/completions. */
export function needsResponsesApi(errorBody: string): boolean {
  return /\/v1\/responses/i.test(errorBody) && /function tools/i.test(errorBody);
}

/** Derive the Responses API URL from a chat-completions endpoint. */
export function responsesUrlFromChatEndpoint(endpoint: string): URL {
  const url = validateGatewayConfiguration({ endpoint, bearerToken: 'x', model: 'x', protocol: 'openai-chat' });
  let path = url.pathname.replace(/\/+$/, '') || '';
  if (path.endsWith('/chat/completions')) path = `${path.slice(0, -'/chat/completions'.length)}/responses`;
  else if (path.endsWith('/v1')) path = `${path}/responses`;
  else if (!path || path === '/') path = '/v1/responses';
  else path = `${path}/responses`;
  url.pathname = path;
  return url;
}

/** Chat messages as Responses API input items: tool calls and their results become function_call items. */
export function responsesInput(messages: ModelToolRequest['messages']): Record<string, unknown>[] {
  const items: Record<string, unknown>[] = [];
  for (const message of messages) {
    if (message.role === 'tool') {
      items.push({ type: 'function_call_output', call_id: message.tool_call_id ?? 'call_0', output: message.content ?? '' });
      continue;
    }
    if (message.content) items.push({ role: message.role, content: message.content });
    for (const call of message.tool_calls ?? []) {
      items.push({ type: 'function_call', call_id: call.id, name: call.function.name, arguments: call.function.arguments });
    }
  }
  return items;
}

/** Visible text and function calls from a Responses API reply. */
export function parseResponsesOutput(body: unknown): { text: string; toolCalls: ToolCall[]; truncated: boolean; inputTokens: number | null; outputTokens: number | null } {
  const reply = body as {
    output?: { type?: string; content?: { type?: string; text?: string }[]; call_id?: string; id?: string; name?: string; arguments?: unknown }[];
    status?: string;
    usage?: { input_tokens?: number; output_tokens?: number };
  };
  const text: string[] = [];
  const raw: { id: string; function: { name: unknown; arguments: unknown } }[] = [];
  for (const item of reply.output ?? []) {
    if (item.type === 'message') {
      for (const part of item.content ?? []) if (part.type === 'output_text' && part.text) text.push(part.text);
    } else if (item.type === 'function_call') {
      raw.push({ id: item.call_id ?? item.id ?? `call_${raw.length}`, function: { name: item.name, arguments: item.arguments } });
    }
  }
  return {
    text: stripThinkTags(text.join('\n')),
    toolCalls: parseToolCalls(raw),
    truncated: reply.status === 'incomplete',
    ...readTokenUsage(reply),
  };
}

/**
 * Tool-capable chat completions. Returns assistant text and/or tool_calls.
 * Callers must execute tools server-side; never trust model-claimed side effects alone.
 */
export async function invokeModelWithTools(
  config: GatewayConfiguration,
  request: ModelToolRequest,
  options: { signal?: AbortSignal; fetcher?: typeof fetch } = {}
): Promise<ModelToolResult> {
  const endpoint = validateGatewayConfiguration(config);
  const input = parseOrInvalidResponse(() => modelToolRequestSchema.parse(fitToolRequest(request)), 'request_schema');
  const fetcher = tracedFetch(config, options.fetcher ?? config.fetcher ?? fetch);
  const controller = new AbortController();
  const cancel = () => controller.abort();
  if (options.signal?.aborted) throw new GatewayError('cancelled', { kind: 'cancelled' });
  options.signal?.addEventListener('abort', cancel, { once: true });
  const timer = callTimer(config, cancel);
  const started = Date.now();
  try {
    const nativeBody = {
      model: config.model,
      messages: input.messages.map(({ providerContinuation: _continuation, ...message }) => message),
      ...completionLimitBody(config.model, input.maxOutputTokens),
      tools: input.tools,
      ...(config.promptCache ? { cache_control: { type: 'ephemeral' } } : {}),
      ...streamBody(config),
    };
    const send = (extra: Record<string, unknown>) =>
      fetcher(endpoint, {
        method: 'POST',
        redirect: 'error',
        cache: 'no-store',
        signal: controller.signal,
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${config.bearerToken}` },
        body: JSON.stringify(
          config.toolMode === 'prompted'
            ? {
                model: config.model,
                messages: promptedToolMessages(input.messages, input.tools),
                ...completionLimitBody(config.model, input.maxOutputTokens),
                ...streamBody(config),
              }
            : { ...nativeBody, ...extra }
        ),
      });
    const modelId = modelIdBase(config.model);
    const responseRouteKey = `${endpoint.href}:${modelId}`;
    // The Responses API route, for models OpenAI will not run function tools on through chat completions.
    const viaResponses = async (): Promise<ModelToolResult> => {
      responsesOnlyModels.add(responseRouteKey);
      const url = responsesUrlFromChatEndpoint(config.endpoint);
      const post = (effort: string) => {
        timer.touch();
        return fetcher(url, {
          method: 'POST',
          redirect: 'error',
          cache: 'no-store',
          signal: controller.signal,
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${config.bearerToken}` },
          body: JSON.stringify({
            model: config.model,
            input: responsesInput(input.messages),
            tools: input.tools.map((t) => ({ type: 'function', name: t.function.name, description: t.function.description, parameters: t.function.parameters })),
            max_output_tokens: input.maxOutputTokens,
            reasoning: { effort },
            store: false,
          }),
        });
      };
      let effort = learnedReasoningEffort.get(modelId) ?? 'low';
      let reply = await post(effort);
      if (reply.status === 400) {
        const supported = supportedReasoningEfforts(await reply.clone().text().catch(() => ''));
        if (supported && !supported.includes(effort)) {
          effort = pickReasoningEffort(supported);
          reply = await post(effort);
        }
      }
      if (!reply.ok) throw await httpGatewayError(reply, config.bearerToken);
      learnedReasoningEffort.set(modelId, effort);
      const raw = await readBoundedJson(reply, 512000);
      recordResponseIdentity(reply, raw);
      const parsed = parseResponsesOutput(raw);
      if (!parsed.toolCalls.length && !parsed.text) {
        throw new GatewayError('invalid_response', { kind: 'empty_content', finishReason: parsed.truncated ? 'length' : null, contentChars: 0, hasToolCalls: false, hasReasoning: false });
      }
      markValidated(reply);
      return {
        content: parsed.text,
        toolCalls: parsed.toolCalls,
        model: config.model,
        inputTokens: parsed.inputTokens,
        outputTokens: parsed.outputTokens,
        latencyMs: Date.now() - started,
        finishReason: parsed.toolCalls.length ? 'tool_calls' : parsed.truncated ? 'length' : 'stop',
      };
    };
    if (config.toolMode !== 'prompted' && responsesOnlyModels.has(responseRouteKey)) return await viaResponses();

    // Anthropic's own API in its native format, where prompt caching works; the reply is read like any other below.
    const native = isAnthropicDirect(endpoint);

    let response = native
      ? await fetcher(anthropicMessagesUrl(endpoint), {
          method: 'POST',
          redirect: 'error',
          cache: 'no-store',
          signal: controller.signal,
          headers: anthropicHeaders(config.bearerToken),
          body: JSON.stringify(parseOrInvalidResponse(() => anthropicRequestBody({
            model: config.model,
            messages: config.toolMode === 'prompted' ? promptedToolMessages(input.messages, input.tools) : input.messages,
            maxOutputTokens: input.maxOutputTokens,
            tools: config.toolMode === 'prompted' ? undefined : input.tools,
            cache: config.promptCache,
            stream: config.stream,
          }))),
        })
      : await send(toolCallReasoningBody(config.model));
    if (!native && response.status === 400 && config.toolMode !== 'prompted' && 'reasoning_effort' in toolCallReasoningBody(config.model)) {
      // A model that rejects `none` says which efforts it accepts: retry once with the cheapest, and remember it.
      let errorText = await response.clone().text().catch(() => '');
      const supported = supportedReasoningEfforts(errorText);
      if (supported) {
        const effort = pickReasoningEffort(supported);
        learnedReasoningEffort.set(modelId, effort);
        response = await send({ reasoning_effort: effort });
        errorText = response.status === 400 ? await response.clone().text().catch(() => '') : '';
      }
      // Some of those models only run function tools on the Responses API; use it from here on.
      if (needsResponsesApi(errorText)) return await viaResponses();
    }
    if (!response.ok) {
      throw await httpGatewayError(response, config.bearerToken);
    }
    const parsed = await readCompletion(response, config, native, timer.touch);
    tallyCache(parsed, config);
    const choice = parsed.choices[0]!;
    let toolCalls = parseToolCalls(choice.message.tool_calls);
    let visible = visibleAssistantText(choice.message);
    // Hosts without a tool-call parser return the model's call as text; read it back for offered tools only.
    if (!toolCalls.length && visible.text) {
      const fromText = toolCallsFromText(visible.text, input.tools.map((t) => t.function.name));
      if (fromText.calls.length) {
        toolCalls = fromText.calls;
        visible = { ...visible, text: fromText.rest };
      }
    }
    if (!toolCalls.length && !visible.text) {
      throw new GatewayError('invalid_response', {
        kind: 'empty_content',
        finishReason: choice.finish_reason ?? null,
        contentChars: 0,
        hasToolCalls: false,
        hasReasoning: visible.hasReasoning,
      });
    }
    // Accept truncated text-only replies (plain path already does); only empty+no-tools fails above.
    markValidated(response);
    return {
      content: visible.text,
      toolCalls,
      ...(parsed.providerContinuation ? { providerContinuation: parsed.providerContinuation } : {}),
      model: config.model,
      ...readTokenUsage(parsed),
      latencyMs: Date.now() - started,
      finishReason: choice.finish_reason ?? null,
    };
  } catch (error) {
    if (error instanceof GatewayError) throw error;
    if (options.signal?.aborted) throw new GatewayError('cancelled', { kind: 'cancelled' });
    throw new GatewayError('unavailable', { kind: controller.signal.aborted ? 'timeout' : 'transport' });
  } finally {
    timer.clear();
    options.signal?.removeEventListener('abort', cancel);
  }
}

export type ImageGenerationResult = {
  mimeType: string;
  /** Raw base64 without data: prefix, when returned by the host. */
  b64: string | null;
  /** HTTPS image URL when the host returns a URL instead of b64. */
  url: string | null;
};

/** OpenAI-compatible image generation via company or local images endpoint. */
export async function generateImage(
  config: GatewayConfiguration,
  input: { prompt: string; size?: '1024x1024' | '512x512' | '256x256'; signal?: AbortSignal; fetcher?: typeof fetch }
): Promise<ImageGenerationResult> {
  validateGatewayConfiguration(config);
  const prompt = input.prompt.trim().slice(0, 4000);
  if (!prompt) throw new GatewayError('configuration');
  const endpoint = imagesUrlFromChatEndpoint(config.endpoint);
  const controller = new AbortController();
  const cancel = () => controller.abort();
  if (input.signal?.aborted) throw new GatewayError('cancelled');
  input.signal?.addEventListener('abort', cancel, { once: true });
  const timeout = setTimeout(cancel, config.timeoutMs ?? 90000);
  try {
    const response = await (input.fetcher ?? fetch)(endpoint, {
      method: 'POST',
      redirect: 'error',
      cache: 'no-store',
      signal: controller.signal,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${config.bearerToken}` },
      body: JSON.stringify({
        model: config.model,
        prompt,
        n: 1,
        size: input.size ?? '1024x1024',
        response_format: 'b64_json',
      }),
    });
    if (!response.ok) {
      await response.body?.cancel();
      if (response.status === 401 || response.status === 403) throw new GatewayError('credentials');
      if (response.status === 429) throw new GatewayError('rate_limit');
      throw new GatewayError('unavailable');
    }
    const parsed = imageResponseSchema.parse(await readBoundedJson(response, 8_000_000));
    const first = parsed.data[0]!;
    if (first.b64_json?.trim()) {
      return { mimeType: 'image/png', b64: first.b64_json.trim(), url: null };
    }
    if (first.url?.startsWith('https:')) {
      return { mimeType: 'image/png', b64: null, url: first.url };
    }
    throw new GatewayError('invalid_response');
  } catch (error) {
    if (error instanceof GatewayError) throw error;
    if (input.signal?.aborted) throw new GatewayError('cancelled');
    throw new GatewayError('unavailable');
  } finally {
    clearTimeout(timeout);
    input.signal?.removeEventListener('abort', cancel);
  }
}
