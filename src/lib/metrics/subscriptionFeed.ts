import 'server-only';
import { lookup } from 'node:dns/promises';
import { assertSafePublicHttpsUrl, isSafePublicHost } from '@/lib/ai/tools/ssrf';
import { ConnectorError } from '@/lib/connectors/contracts';
import { pinnedHttpsJson } from '@/lib/connectors/transport';
import type { FetchLike } from '@/lib/utils/fetchLike';
import { parseSubscriptionCredential, subscriptionReportSchema, SUBSCRIPTION_MAX_DAYS, type SubscriptionReport } from './subscriptionContract';

export class SubscriptionFeedError extends Error {
  constructor(readonly code: 'credential' | 'unreachable' | 'invalid', message: string) { super(message); }
}

/** Fetches one window of daily totals. The token only ever goes to the saved public HTTPS address. */
async function readWindow(base: string, token: string, from: string, to: string, fetchImpl?: FetchLike): Promise<SubscriptionReport> {
  const url = assertSafePublicHttpsUrl(`${base}/daily?from=${from}&to=${to}`);
  const headers = { accept: 'application/json', authorization: `Bearer ${token}` };
  let body: unknown;
  // Tests inject a fetch; everything else goes to the checked address with no redirects.
  if (fetchImpl && fetchImpl !== fetch) {
    const res = await fetchImpl(url.href, { headers, redirect: 'error' });
    if (!res.ok) throw new ConnectorError('transport', `Connector returned HTTP ${res.status}.`);
    body = await res.json();
  } else {
    const addresses = await lookup(url.hostname, { all: true });
    if (!addresses.length || addresses.some((a) => !isSafePublicHost(a.address))) throw new SubscriptionFeedError('unreachable', 'The address must be a public website.');
    const address = addresses.find((a) => a.family === 4);
    if (!address) throw new SubscriptionFeedError('unreachable', 'The website needs a public IPv4 address.');
    body = await pinnedHttpsJson(url, address.address, 'GET', headers, '');
  }
  const parsed = subscriptionReportSchema.safeParse(body);
  if (!parsed.success) throw new SubscriptionFeedError('invalid', `The subscription report was rejected: ${parsed.error.issues[0].message}`);
  const { coverage } = parsed.data;
  if (coverage && (coverage.from < from || coverage.to > to)) throw new SubscriptionFeedError('invalid', 'The subscription report covers days that were not requested.');
  return parsed.data;
}

/** Reads any number of days, oldest first, in windows the source accepts. All windows or none. */
export async function readSubscriptionFeed(credential: string, from: string, to: string, fetchImpl?: FetchLike): Promise<SubscriptionReport> {
  const access = parseSubscriptionCredential(credential);
  if (!access) throw new SubscriptionFeedError('credential', 'Enter the full https:// address and the read-only token.');
  try {
    let merged: SubscriptionReport | null = null;
    for (let start = Date.parse(from); start <= Date.parse(to); start += SUBSCRIPTION_MAX_DAYS * 86_400_000) {
      const end = Math.min(start + (SUBSCRIPTION_MAX_DAYS - 1) * 86_400_000, Date.parse(to));
      const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
      const next = await readWindow(access.base, access.token, iso(start), iso(end), fetchImpl);
      if (!merged) { merged = next; continue; }
      if (merged.source.id !== next.source.id || merged.currency !== next.currency || merged.source.environment !== next.source.environment) throw new SubscriptionFeedError('invalid', 'The source changed while it was being read.');
      if (merged.coverage && next.coverage && Date.parse(next.coverage.from) !== Date.parse(merged.coverage.to) + 86_400_000) throw new SubscriptionFeedError('invalid', 'The subscription report has a gap in its days.');
      const plans: Map<string, SubscriptionReport['plans'][number]> = new Map([...merged.plans, ...next.plans].map((p) => [`${p.product}|${p.id}`, p]));
      merged = { ...next, rows: [...merged.rows, ...next.rows], plans: [...plans.values()],
        coverage: merged.coverage && next.coverage ? { from: merged.coverage.from, to: next.coverage.to } : next.coverage ?? merged.coverage };
    }
    if (!merged) throw new SubscriptionFeedError('invalid', 'No completed days to read.');
    return merged;
  } catch (error) {
    if (error instanceof SubscriptionFeedError) throw error;
    if (error instanceof ConnectorError && /HTTP 40[13]/.test(error.message)) throw new SubscriptionFeedError('credential', 'The source rejected this token.');
    if (error instanceof ConnectorError && error.code === 'invalid_response') throw new SubscriptionFeedError('invalid', 'The address did not return a subscription report.');
    throw new SubscriptionFeedError('unreachable', error instanceof ConnectorError ? `The subscription source is unavailable (${error.message.replace(/^Connector /, '').replace(/\.$/, '')}).` : 'The subscription source could not be reached.');
  }
}
