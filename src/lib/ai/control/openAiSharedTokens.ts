import 'server-only';
import mongoose, { Schema, type Model } from 'mongoose';
import { GatewayError } from '@nucleas/ai-core/gateway';

export const DAILY_TOKENS = { standard: 250_000, small: 2_500_000 } as const;
type Pool = keyof typeof DAILY_TOKENS;
const standard = new Set(['gpt-5.4', 'gpt-5.2', 'gpt-5.1', 'gpt-5', 'gpt-4.1', 'gpt-4o', 'o1', 'o3']);
const small = new Set(['gpt-5.4-mini', 'gpt-5.4-nano', 'gpt-5-mini', 'gpt-5-nano', 'gpt-4.1-mini', 'gpt-4.1-nano', 'gpt-4o-mini', 'o3-mini', 'o4-mini']);
export function openAiPool(model: string): Pool | null {
  return standard.has(model) ? 'standard' : small.has(model) ? 'small' : null;
}

type Counter = { _id: string; tokens: number; expiresAt: Date };
const schema = new Schema<Counter>({ _id: String, tokens: Number, expiresAt: { type: Date, expires: 0 } });
const Daily: Model<Counter> = mongoose.models.OpenAiSharedTokens ?? mongoose.model<Counter>('OpenAiSharedTokens', schema);
const dayMs = 86_400_000;
const id = (pool: Pool, at: number) => new Date(at).toISOString().slice(0, 10) + ':' + pool;

// Direct OpenAI credentials on this installation share a conservative account-wide meter.
export async function allowanceRemaining() {
  const at = Date.now();
  const rows = await Daily.find({ _id: { $in: [id('small', at), id('standard', at)] } }).lean();
  const left = (pool: Pool) => Math.max(0, DAILY_TOKENS[pool] - (rows.find(r => r._id === id(pool, at))?.tokens ?? 0));
  return { standard: left('standard'), small: left('small') };
}

export function sharedTokenFetch(requireAllowance: boolean, transport: typeof fetch = fetch): typeof fetch {
  return async (url, init) => {
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : {};
    const pool = typeof body.model === 'string' ? openAiPool(requireAllowance ? body.model : body.model.replace(/-\d{4}-\d{2}-\d{2}$/, '')) : null;
    const address = new URL(String(url));
    const plain = address.href === 'https://api.openai.com/v1/chat/completions' && !body.stream && !body.tools &&
      Array.isArray(body.messages) && body.messages.every((m: { content?: unknown }) => typeof m.content === 'string');
    const cap = body.max_completion_tokens ?? body.max_tokens;
    const refuse = () => new GatewayError('unavailable', { kind: 'shared_token_allowance' });
    if (!pool || address.origin !== 'https://api.openai.com' || !plain || !Number.isSafeInteger(cap) || cap <= 0) {
      if (requireAllowance) throw refuse();
      // Streaming text or multimodal requests can also consume the pool. Count conservatively.
      if (!pool || address.origin !== 'https://api.openai.com' || body.tools?.length) return transport(url, init);
    }
    const at = Date.now();
    const untilReset = dayMs - at % dayMs;
    if (requireAllowance && untilReset < 180_000) throw refuse();
    const key = id(pool, at);
    const bound = plain && Number.isSafeInteger(cap) && cap > 0
      ? Buffer.byteLength(String(init?.body), 'utf8') + cap + 256 + body.messages.length * 16
      : DAILY_TOKENS[pool];
    async function book(key: string, limited: boolean) {
      await Daily.updateOne({ _id: key }, { $setOnInsert: { tokens: 0, expiresAt: new Date(at + 4 * dayMs) } }, { upsert: true })
        .catch(error => { if (error?.code !== 11000) throw error; });
      const result = await Daily.updateOne({ _id: key, ...(limited ? { tokens: { $lte: DAILY_TOKENS[pool!] - bound } } : {}) }, { $inc: { tokens: bound } });
      if (!result.matchedCount) throw refuse();
    }
    await book(key, requireAllowance);
    // Calls near midnight may be attributed to either UTC day by the provider.
    if (untilReset < 180_000) await book(id(pool, at + dayMs), false);
    const reply = await transport(url, init);
    if (plain && reply.ok) {
      const data = await reply.clone().json().catch(() => null);
      const actual = data?.usage?.total_tokens;
      if (Number.isSafeInteger(actual) && actual > 0) {
        await Daily.updateOne({ _id: key }, { $inc: { tokens: actual - bound } }).catch(() => undefined);
      }
    }
    // Missing usage, network failures and crashes leave the reservation in place until reset.
    return reply;
  };
}
