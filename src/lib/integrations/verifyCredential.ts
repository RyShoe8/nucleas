import type { FetchLike } from '@/lib/utils/fetchLike';
import { readSubscriptionFeed, SubscriptionFeedError } from '@/lib/metrics/subscriptionFeed';

/**
 * Verifies an API credential against its provider before it is stored. Deterministic code only;
 * never logs or returns the credential. `fetchImpl` is injectable for tests.
 */

export type VerifyOutcome =
  | { ok: true; accountLabel?: string; planLabel?: string; planLimited?: boolean }
  | { ok: false; reason: 'invalid_credential' | 'wrong_key_type' | 'plan_limited' | 'unreachable' | 'unsupported'; message: string };

const TIMEOUT_MS = 10_000;

async function getJson(fetchImpl: FetchLike, url: string, headers: Record<string, string>) {
  const res = await fetchImpl(url, { headers: { accept: 'application/json', ...headers }, signal: AbortSignal.timeout(TIMEOUT_MS), redirect: 'error' });
  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    body = null;
  }
  return { status: res.status, body: (body ?? {}) as Record<string, unknown> };
}

/** Provider-supplied error text (Mercury, Brevo, Stripe, Vercel shapes), bounded. Never contains the credential. */
function providerReason(body: Record<string, unknown>, credential: string): string | null {
  const e = body.errors as Record<string, unknown> | undefined;
  const err = body.error as Record<string, unknown> | string | undefined;
  const parts = [
    typeof e?.errorCode === 'string' ? e.errorCode : null,
    typeof e?.message === 'string' ? e.message : null,
    typeof body.code === 'string' ? body.code : null,
    typeof body.message === 'string' ? body.message : null,
    typeof err === 'string' ? err : typeof err?.message === 'string' ? err.message : null,
  ].filter((p): p is string => Boolean(p));
  if (!parts.length) return null;
  const text = [...new Set(parts)].join(': ').slice(0, 200);
  return credential.length >= 8 && text.includes(credential) ? null : text;
}

function authFailure(status: number, body: Record<string, unknown> = {}, credential = ''): VerifyOutcome | null {
  if (status === 401 || status === 403) {
    const reason = providerReason(body, credential);
    return { ok: false, reason: 'invalid_credential', message: `The provider rejected this credential${reason ? ` (${reason})` : ''}.` };
  }
  if (status >= 500) return { ok: false, reason: 'unreachable', message: `Provider returned ${status}. Try again shortly.` };
  return null;
}

export async function verifyCredential(provider: string, credential: string, fetchImpl: FetchLike = fetch): Promise<VerifyOutcome> {
  const key = credential.trim();
  if (!key) return { ok: false, reason: 'invalid_credential', message: 'Credential is empty.' };
  try {
    switch (provider) {
      case 'brevo': {
        const { status, body } = await getJson(fetchImpl, 'https://api.brevo.com/v3/account', { 'api-key': key });
        const fail = authFailure(status, body, key);
        if (fail) return fail;
        const plans = Array.isArray(body.plan) ? (body.plan as { type?: string }[]).map((p) => p.type).filter(Boolean) : [];
        return { ok: true, accountLabel: String(body.companyName ?? body.email ?? 'Brevo account'), planLabel: plans.join(', ') || undefined };
      }
      case 'stripe': {
        // Company Stripe access must be a restricted read-only key, never a full secret key.
        if (!key.startsWith('rk_')) {
          return { ok: false, reason: 'wrong_key_type', message: 'Use a restricted key (rk_…) with read-only permissions, not a secret key.' };
        }
        const { status, body } = await getJson(fetchImpl, 'https://api.stripe.com/v1/charges?limit=1', { authorization: `Bearer ${key}` });
        if (status === 403) return { ok: false, reason: 'invalid_credential', message: 'Key is valid but lacks read access to charges.' };
        const fail = authFailure(status, body, key);
        if (fail) return fail;
        if (status !== 200) return { ok: false, reason: 'invalid_credential', message: `Stripe returned ${status}.` };
        const livemode = Array.isArray(body.data) && (body.data[0] as { livemode?: boolean } | undefined)?.livemode;
        return { ok: true, accountLabel: key.startsWith('rk_test_') ? 'Stripe (test mode)' : 'Stripe', planLabel: livemode === false ? 'test' : undefined };
      }
      case 'subscriptions': {
        const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
        try {
          const report = await readSubscriptionFeed(key, yesterday, yesterday, fetchImpl);
          if (report.source.environment !== 'live') return { ok: false, reason: 'wrong_key_type', message: `${report.source.name} is reporting test data. Connect its live address.` };
          return { ok: true, accountLabel: `${report.source.name} · ${report.products.map((p) => p.name).join(', ')} · ${report.currency}`.slice(0, 200) };
        } catch (error) {
          if (error instanceof SubscriptionFeedError) return { ok: false, reason: error.code === 'unreachable' ? 'unreachable' : 'invalid_credential', message: error.message };
          throw error;
        }
      }
      case 'serper': {
        // Serper has no free account endpoint, so the check is one real search (one credit).
        const res = await fetchImpl('https://google.serper.dev/search', { method: 'POST', headers: { 'x-api-key': key, 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify({ q: 'serper api check', num: 1 }), signal: AbortSignal.timeout(TIMEOUT_MS), redirect: 'error' });
        const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
        const fail = authFailure(res.status, body, key);
        if (fail) return fail;
        if (res.status === 400 && /credit/i.test(JSON.stringify(body))) return { ok: false, reason: 'plan_limited', message: 'This Serper account has no credits left.' };
        if (!res.ok || !Array.isArray(body.organic)) return { ok: false, reason: 'invalid_credential', message: `Serper returned ${res.status}.` };
        return { ok: true, accountLabel: 'Serper' };
      }
      case 'ahrefs': {
        const { status, body } = await getJson(fetchImpl, 'https://api.ahrefs.com/v3/subscription-info/limits-and-usage', { authorization: `Bearer ${key}` });
        // A valid key on a plan without API access answers "Insufficient plan" (status not relied on).
        // The key is kept and marked plan-limited so capabilities light up after an upgrade + re-verify.
        // An invalid key answers 401 ["Error","Unauthorized"].
        if (status >= 400 && /insufficient plan/i.test(JSON.stringify(body))) {
          return { ok: true, accountLabel: 'Ahrefs', planLabel: 'No API access on current plan', planLimited: true };
        }
        const rawReason = Array.isArray(body) && typeof body[1] === 'string' ? body[1] : providerReason(body, key);
        const safeReason = rawReason && !rawReason.includes(key) ? rawReason.slice(0, 200) : null;
        const detail = safeReason ? ` Ahrefs says: ${safeReason}.` : '';
        if (status === 401) return { ok: false, reason: 'invalid_credential', message: `Ahrefs returned HTTP 401 (authentication rejected).${detail} This does not identify the key as an MCP key. Check whether this v3 key is active, unexpired, and copied completely.` };
        if (status === 403) return { ok: false, reason: 'plan_limited', message: `Ahrefs returned HTTP 403 (access denied).${detail} Check this key’s permissions, API limits, and workspace subscription. This is not evidence of the wrong key type.` };
        if (status === 429) return { ok: false, reason: 'unreachable', message: 'Ahrefs returned HTTP 429 (rate limited). Wait and retry verification.' };
        const fail = authFailure(status, body, key);
        if (fail) return fail;
        if (status !== 200 || !body.limits_and_usage || typeof body.limits_and_usage !== 'object') return { ok: false, reason: 'unreachable', message: `Ahrefs returned an unexpected verification response (HTTP ${status}). The key has not been verified; try again.` };
        const limits = (body.limits_and_usage ?? {}) as Record<string, unknown>;
        const plan = typeof limits.subscription === 'string' ? limits.subscription : undefined;
        const used = typeof limits.units_usage_workspace === 'number' ? limits.units_usage_workspace : undefined;
        const cap = typeof limits.units_limit_workspace === 'number' ? limits.units_limit_workspace : undefined;
        const units = used !== undefined && cap !== undefined ? ` · ${used.toLocaleString('en-US')}/${cap.toLocaleString('en-US')} units` : '';
        return { ok: true, accountLabel: 'Ahrefs', planLabel: plan ? `${plan}${units}` : undefined, planLimited: cap === 0 };
      }
      case 'posthog': {
        const { status, body } = await getJson(fetchImpl, 'https://us.posthog.com/api/users/@me/', { authorization: `Bearer ${key}` });
        const fail = authFailure(status, body, key);
        if (fail) return fail;
        return { ok: true, accountLabel: String((body.organization as { name?: string } | undefined)?.name ?? 'PostHog') };
      }
      case 'mercury': {
        // Lists accounts only to prove access; balances are never returned from verification.
        const { status, body } = await getJson(fetchImpl, 'https://api.mercury.com/api/v1/accounts', { authorization: `Bearer ${key}` });
        const fail = authFailure(status, body, key);
        if (fail) return fail;
        if (status !== 200) return { ok: false, reason: 'invalid_credential', message: `Mercury returned ${status}.` };
        const count = Array.isArray(body.accounts) ? body.accounts.length : 0;
        return { ok: true, accountLabel: `Mercury · ${count} account${count === 1 ? '' : 's'}` };
      }
      case 'vercel': {
        const { status, body } = await getJson(fetchImpl, 'https://api.vercel.com/v2/user', { authorization: `Bearer ${key}` });
        const fail = authFailure(status, body, key);
        if (fail) return fail;
        return { ok: true, accountLabel: String((body.user as { username?: string } | undefined)?.username ?? 'Vercel') };
      }
      case 'facebook': {
        // Only a Page token proves access to a Page; a personal user token has no Page category.
        const { status, body } = await getJson(fetchImpl, 'https://graph.facebook.com/v21.0/me?fields=id,name,category', { authorization: `Bearer ${key}` });
        const error = (body.error ?? {}) as { code?: number; message?: string };
        if (status === 200 && body.id) return { ok: true, accountLabel: String(body.name ?? 'Facebook Page') };
        if (error.code === 100 && /category/i.test(String(error.message ?? ''))) {
          return { ok: false, reason: 'wrong_key_type', message: 'That is a personal user token. Generate a Page access token for the company Page instead.' };
        }
        if (error.code === 190 || status === 401 || status === 403) {
          return { ok: false, reason: 'invalid_credential', message: 'Facebook rejected this token. It may be expired or revoked; generate a new Page access token.' };
        }
        const fail = authFailure(status, body, key);
        if (fail) return fail;
        return { ok: false, reason: 'invalid_credential', message: `Facebook returned ${status}.` };
      }
      case 'bluesky': {
        // App passwords only (xxxx-xxxx-xxxx-xxxx); the account password must never be stored.
        const split = key.indexOf(':');
        const identifier = split > 0 ? key.slice(0, split).trim().replace(/^@/, '') : '';
        const password = split > 0 ? key.slice(split + 1).trim() : '';
        if (!identifier) return { ok: false, reason: 'invalid_credential', message: 'Enter the handle and app password as handle:app-password.' };
        if (!/^[a-z0-9]{4}(-[a-z0-9]{4}){3}$/i.test(password)) {
          return { ok: false, reason: 'wrong_key_type', message: 'Use an app password (xxxx-xxxx-xxxx-xxxx) from Bluesky Settings → Privacy and security → App passwords, not the account password.' };
        }
        const res = await fetchImpl('https://bsky.social/xrpc/com.atproto.server.createSession', {
          method: 'POST',
          headers: { 'content-type': 'application/json', accept: 'application/json' },
          body: JSON.stringify({ identifier, password }),
          signal: AbortSignal.timeout(TIMEOUT_MS),
          redirect: 'error',
        });
        const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
        const fail = authFailure(res.status === 400 ? 401 : res.status, body, password);
        if (fail) return fail;
        if (res.status !== 200) return { ok: false, reason: 'invalid_credential', message: `Bluesky returned ${res.status}.` };
        return { ok: true, accountLabel: typeof body.handle === 'string' ? `@${body.handle}` : `@${identifier}` };
      }
      default:
        return { ok: false, reason: 'unsupported', message: `${provider} is not connected with an API key.` };
    }
  } catch (err) {
    const timeout = err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
    return { ok: false, reason: 'unreachable', message: timeout ? 'Provider did not respond in time.' : 'Could not reach the provider.' };
  }
}
