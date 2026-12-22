import 'server-only';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { askEngine } from '@/lib/ai/engine/ask';
import { checkPage } from '@/lib/ai/research/pageChecks';
import { researchSearch } from '@/lib/ai/tools/webSearch';
import { assertSafePublicHttpsUrl, isSafePublicHost } from '@/lib/ai/tools/ssrf';
import { signature } from '@/lib/connectors/transport';
import type { IntegratorDeps } from './types';

export const GAMES_PATH = '/api/integrations/nucleas/games';

/** Signed JSON request to the site's games endpoint. Errors carry the site's own message. */
export async function siteCall(origin: string, secret: string, method: 'GET' | 'POST', op: string, query: Record<string, string> = {}, body?: unknown): Promise<unknown> {
  const endpoint = assertSafePublicHttpsUrl(`${origin}${GAMES_PATH}`);
  if (endpoint.origin !== origin) throw new Error('Site origin is not a plain HTTPS origin.');
  endpoint.searchParams.set('op', op);
  for (const [k, v] of Object.entries(query)) endpoint.searchParams.set(k, v);
  const addresses = await lookup(endpoint.hostname, { all: true });
  if (!addresses.length || addresses.some((a) => isIP(a.address) !== 4 || !isSafePublicHost(a.address))) throw new Error('Site must resolve only to public IPv4 addresses.');
  const raw = method === 'POST' ? JSON.stringify(body ?? {}) : '';
  const timestamp = String(Math.floor(Date.now() / 1000));
  const response = await fetch(endpoint.href, {
    method, redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(60_000),
    headers: { 'content-type': 'application/json', 'x-nucleas-timestamp': timestamp, 'x-nucleas-signature': signature(secret, timestamp, method, endpoint.href, raw) },
    ...(method === 'POST' ? { body: raw } : {}),
  });
  const text = await response.text();
  if (text.length > 4_000_000) throw new Error('Site response exceeds limit.');
  const parsed = text ? JSON.parse(text) as { error?: string } : {};
  if (!response.ok) throw new Error(`Site ${op} failed (HTTP ${response.status}): ${parsed.error ?? 'no detail'}`);
  return parsed;
}

export function liveDeps(input: { organizationId: string; userId: string; origin: string; secret: string }): IntegratorDeps {
  return {
    async ask({ need, system, user, maxTokens }) {
      const answer = await askEngine({ organizationId: input.organizationId, userId: input.userId, need, system, user, maxTokens, maxAttempts: 2, attemptTimeoutMs: 240_000 });
      return answer ? { text: answer.text, model: answer.model, costMicros: answer.costMicros ?? 0 } : null;
    },
    async search(query) {
      const result = await researchSearch(query, { limit: 4, depth: 'standard', organizationId: input.organizationId });
      return result.hits.map((h) => ({ title: h.title, url: h.url, text: (h.extract || h.snippet || '').trim() }));
    },
    openPage: (url) => checkPage(url),
    async github(path) {
      const response = await fetch(`https://api.github.com/${path}`, {
        headers: { accept: 'application/vnd.github+json', 'user-agent': 'nucleas-game-integrator', ...(process.env.GITHUB_TOKEN ? { authorization: `Bearer ${process.env.GITHUB_TOKEN}` } : {}) },
        signal: AbortSignal.timeout(20_000), cache: 'no-store',
      }).catch(() => null);
      return response?.ok ? response.json() : null;
    },
    site: (method, op, query, body) => siteCall(input.origin, input.secret, method, op, query, body),
    now: () => new Date(),
  };
}
