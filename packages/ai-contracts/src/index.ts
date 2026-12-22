import { z } from 'zod';
export * from './execution';

export const objectIdSchema = z.string().regex(/^[a-f0-9]{24}$/i);
export const runStateSchema = z.enum([
  'queued', 'running', 'waiting_for_approval', 'review_required', 'reviewing',
  'revision_required', 'awaiting_acceptance', 'completed', 'blocked', 'failed',
  'cancellation_requested', 'cancelled',
]);
/** Outer bounds only; each call is sized to its model's context window (see contextBudgetChars). */
export const MAX_MESSAGE_CHARS = 1_200_000;
export const MAX_REQUEST_CHARS = 1_500_000;

export const modelRequestSchema = z.object({
  role: z.enum(['architect', 'worker', 'reviewer']),
  messages: z.array(z.object({
    role: z.enum(['system', 'user', 'assistant']),
    content: z.string().max(MAX_MESSAGE_CHARS),
  }).strict()).min(1).max(400),
  maxOutputTokens: z.number().int().min(1).max(32768),
  images: z.array(z.string().max(1_500_000).regex(/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/)).max(4).optional(),
  /** Constrain the reply to JSON: a schema (guided decoding where the host supports it) or any object. */
  responseFormat: z.union([
    z.object({ type: z.literal('json_schema'), name: z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/), schema: z.record(z.string(), z.unknown()) }).strict(),
    z.object({ type: z.literal('json_object') }).strict(),
  ]).optional(),
}).strict().superRefine((value, ctx) => {
  // Callers size prompts to each model's context window; this is only an outer safety bound.
  if (value.messages.reduce((size, message) => size + message.content.length, 0) > MAX_REQUEST_CHARS) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Context exceeds the request limit.' });
  }
});
export type ModelRequest = z.infer<typeof modelRequestSchema>;
export type ModelResult = {
  content: string;
  model: string;
  inputTokens: number | null;
  outputTokens: number | null;
  latencyMs: number;
  finishReason: string | null;
};

export const toolCallSchema = z
  .object({
    id: z.string().min(1).max(128),
    type: z.literal('function'),
    function: z
      .object({
        name: z.string().min(1).max(64),
        arguments: z.string().max(16000),
      })
      .strict(),
  })
  .strict();

/** Longest tool description a request may carry; longer ones are trimmed by `fitToolDescription`. */
export const MAX_TOOL_DESCRIPTION_CHARS = 1000;

/**
 * Trims a tool description to MAX_TOOL_DESCRIPTION_CHARS, ending at a word boundary with an
 * ellipsis, so a description built from data (company lists, capability text) can never make
 * the whole request invalid.
 */
export function fitToolDescription(description: string, max = MAX_TOOL_DESCRIPTION_CHARS): string {
  if (description.length <= max) return description;
  const cut = description.slice(0, max - 1);
  const space = cut.lastIndexOf(' ');
  return `${(space > max * 0.8 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

export const toolDefinitionSchema = z
  .object({
    type: z.literal('function'),
    function: z
      .object({
        name: z.string().min(1).max(64),
        description: z.string().max(MAX_TOOL_DESCRIPTION_CHARS),
        parameters: z.record(z.unknown()),
      })
      .strict(),
  })
  .strict();

/** Messages for tool-capable chat completions (OpenAI-compatible). */
export const providerContinuationSchema = z.object({
  provider: z.literal('anthropic'),
  model: z.string().min(1).max(200),
  /** Opaque, signed provider content. Round-trip only; never display as an answer. */
  content: z.string().max(512000),
}).strict();
export type ProviderContinuation = z.infer<typeof providerContinuationSchema>;
export const toolCapableMessageSchema = z
  .object({
    role: z.enum(['system', 'user', 'assistant', 'tool']),
    content: z.string().max(MAX_MESSAGE_CHARS).nullable().optional(),
    tool_calls: z.array(toolCallSchema).max(8).optional(),
    tool_call_id: z.string().min(1).max(128).optional(),
    providerContinuation: providerContinuationSchema.optional(),
  })
  .strict();

export const modelToolRequestSchema = z
  .object({
    role: z.enum(['architect', 'worker', 'reviewer']),
    messages: z.array(toolCapableMessageSchema).min(1).max(400),
    maxOutputTokens: z.number().int().min(1).max(32768),
    tools: z.array(toolDefinitionSchema).min(1).max(32),
  })
  .strict();

export type ModelToolRequest = z.infer<typeof modelToolRequestSchema>;
export type ToolCall = z.infer<typeof toolCallSchema>;
export type ToolDefinition = z.infer<typeof toolDefinitionSchema>;

export type ModelToolResult = ModelResult & {
  toolCalls: ToolCall[];
  providerContinuation?: ProviderContinuation;
};

export { toolCallsFromText } from './textToolCalls';
