import { CapabilityError, type CapabilityRunContext } from '../types';
import { googleAccessToken } from './google';

type FetchLike = CapabilityRunContext['fetch'];
const BASE = 'https://googleads.googleapis.com/v26';

// All routes here are reads, including Google's POST-based search services.
async function adsJson<T>(fetchImpl: FetchLike, token: string, path: string, body?: unknown, manager?: string): Promise<T> {
  const res = await fetchImpl(`${BASE}/${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', ...(manager ? { 'login-customer-id': manager } : {}) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(25_000), redirect: 'error',
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    if (res.status === 401) throw new CapabilityError('needs_reauth', 'Reconnect Google Ads to renew authorization.');
    if (res.status === 403) throw new CapabilityError('needs_setup', 'Google Ads access denied. Enable Google Ads API in the OAuth Cloud project, check account access, and obtain Basic or Standard access for keyword planning (Explorer does not include it).');
    if (res.status === 429) throw new CapabilityError('plan_limited', 'Google Ads quota reached. Wait before retrying; keyword planning has stricter limits.');
    throw new CapabilityError('failed', `Google Ads returned HTTP ${res.status}. Check the selected account and research parameters.`);
  }
  if (!data) throw new CapabilityError('failed', 'Google Ads returned an unreadable response.');
  return data as T;
}

type Client = { id: string; descriptiveName?: string; manager?: boolean; status?: string; currencyCode?: string };
export async function listGoogleAdsAccounts(fetchImpl: FetchLike, token: string) {
  const direct = await adsJson<{ resourceNames?: string[] }>(fetchImpl, token, 'customers:listAccessibleCustomers');
  const candidates: { externalId: string; label: string; detail: string }[] = [];
  const errors: unknown[] = [];
  for (const name of direct.resourceNames ?? []) {
    const id = name.replace('customers/', '');
    if (!/^\d{10}$/.test(id)) continue;
    try {
      let pageToken: string | undefined;
      do {
        const page = await adsJson<{ results?: { customerClient: Client }[]; nextPageToken?: string }>(fetchImpl, token, `customers/${id}/googleAds:search`, {
          query: 'SELECT customer_client.id, customer_client.descriptive_name, customer_client.manager, customer_client.status, customer_client.currency_code FROM customer_client',
          ...(pageToken ? { pageToken } : {}),
        }, id);
        for (const { customerClient: c } of page.results ?? []) {
          if (c.manager || c.status !== 'ENABLED' || !/^\d{10}$/.test(c.id)) continue;
          candidates.push({ externalId: `${id}/${c.id}`, label: c.descriptiveName || c.id, detail: `Account ${c.id} · ${c.currencyCode ?? 'currency not supplied'}${id !== c.id ? ` · via manager ${id}` : ''}` });
        }
        pageToken = page.nextPageToken;
      } while (pageToken);
    } catch (err) { errors.push(err); }
  }
  if (!candidates.length && errors.length) throw errors[0];
  return candidates;
}

export function adsCustomer(pin: string) {
  const match = /^(\d{10})\/(\d{10})(?:@[a-f0-9]{24})?$/.exec(pin);
  if (!match) throw new CapabilityError('needs_setup', 'Choose a Google Ads customer account in company Connections.');
  return { manager: match[1], customer: match[2] };
}
const numberOrNull = (value: unknown) => value === undefined || value === null || value === '' || !Number.isFinite(Number(value)) ? null : Number(value);

export async function googleAdsKeywordIdeas(ctx: CapabilityRunContext, input: { keywords: string; country: string; languageId: string; limit: number }) {
  const { manager, customer } = adsCustomer(ctx.access.resource!.externalId);
  const token = await googleAccessToken(ctx);
  const account = await adsJson<{ results?: { customer: { currencyCode?: string } }[] }>(ctx.fetch, token, `customers/${customer}/googleAds:search`, { query: 'SELECT customer.currency_code FROM customer LIMIT 1' }, manager);
  type Metrics = { avgMonthlySearches?: string; competition?: string; competitionIndex?: string; lowTopOfPageBidMicros?: string; highTopOfPageBidMicros?: string; monthlySearchVolumes?: { year: string; month: string; monthlySearches?: string }[] };
  const data = await adsJson<{ results?: { text: string; keywordIdeaMetrics?: Metrics }[]; nextPageToken?: string }>(ctx.fetch, token, `customers/${customer}:generateKeywordIdeas`, {
    keywordSeed: { keywords: input.keywords.split(',').map(s => s.trim()).filter(Boolean) },
    language: `languageConstants/${input.languageId}`, geoTargetConstants: [`geoTargetConstants/${input.country}`],
    keywordPlanNetwork: 'GOOGLE_SEARCH', includeAdultKeywords: false, pageSize: input.limit,
  }, manager);
  return {
    source: 'Google Ads Keyword Planner', customerId: customer, fetchedAt: ctx.now.toISOString(),
    geoTargetId: input.country, languageId: input.languageId, network: 'GOOGLE_SEARCH',
    currency: account.results?.[0]?.customer.currencyCode ?? null,
    caveat: 'Historical search-volume estimates, not visits to this company. Competition measures advertisers, not organic SEO difficulty. Missing metrics are unknown, not zero.',
    hasMore: Boolean(data.nextPageToken),
    ideas: (data.results ?? []).slice(0, input.limit).map(r => {
      const m = r.keywordIdeaMetrics ?? {};
      const low = numberOrNull(m.lowTopOfPageBidMicros), high = numberOrNull(m.highTopOfPageBidMicros);
      return { keyword: r.text, averageMonthlySearches: numberOrNull(m.avgMonthlySearches), advertiserCompetition: m.competition ?? null,
        advertiserCompetitionIndex: numberOrNull(m.competitionIndex), lowTopOfPageBid: low === null ? null : low / 1_000_000,
        highTopOfPageBid: high === null ? null : high / 1_000_000,
        monthlySearches: (m.monthlySearchVolumes ?? []).map(v => ({ year: v.year, month: v.month, searches: numberOrNull(v.monthlySearches) })) };
    }),
  };
}
