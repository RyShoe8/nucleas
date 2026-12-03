import { z } from 'zod';

const amount = z.union([z.string().regex(/^-?\d+(\.\d+)?$/), z.number()]).transform(Number).refine(n => Number.isFinite(n) && Math.abs(n * 1e6) <= Number.MAX_SAFE_INTEGER);
export function parseAccountBalance(provider: string, body: unknown, currency: string): number {
  if (provider === 'openrouter') {
    const parsed = z.object({ data: z.object({ total_credits: amount, total_usage: amount }) }).parse(body);
    return Math.round((parsed.data.total_credits - parsed.data.total_usage) * 1e6);
  }
  const parsed = z.object({ balance_infos: z.array(z.object({ currency: z.string(), total_balance: amount })) }).parse(body);
  const balance = parsed.balance_infos.find(b => b.currency === currency);
  if (!balance) throw new Error('No balance in the selected currency.');
  return Math.round(balance.total_balance * 1e6);
}
export async function fetchAccountBalance(provider: string, token: string, currency: string): Promise<number> {
  const endpoint = provider === 'openrouter' ? 'https://openrouter.ai/api/v1/credits' : provider === 'deepseek' ? 'https://api.deepseek.com/user/balance' : null;
  if (!endpoint) throw new Error('This provider has no supported balance API.');
  const res = await fetch(endpoint, { headers: { Authorization: `Bearer ${token}` }, redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(8000) });
  if (!res.ok) { await res.body?.cancel(); throw new Error(res.status === 403 && provider === 'openrouter' ? 'OpenRouter requires a management key to read account credit.' : `Balance check failed (HTTP ${res.status}).`); }
  const reader = res.body?.getReader();
  if (!reader) throw new Error('Empty balance response.');
  let text = ''; const decoder = new TextDecoder(); let bytes = 0;
  try { while (true) { const part = await reader.read(); if (part.done) break; bytes += part.value.byteLength; if (bytes > 64000) { await reader.cancel(); throw new Error('Balance response too large.'); } text += decoder.decode(part.value, { stream: true }); } text += decoder.decode(); }
  finally { reader.releaseLock(); }
  try { return parseAccountBalance(provider, JSON.parse(text), currency); } catch { throw new Error('No valid account balance in the selected currency.'); }
}

export function isLowBalance(balance: number | null | undefined, threshold: number | null | undefined, checkedAt: Date | null | undefined, now = new Date()): boolean {
  return balance != null && threshold != null && checkedAt != null && now.getTime() - checkedAt.getTime() <= 24 * 60 * 60 * 1000 && balance <= threshold;
}
