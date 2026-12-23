import { z } from 'zod';

/** The response every subscription source returns. See docs/subscription-analytics-api.md. */
export const SUBSCRIPTION_SCHEMA = 'nucleas.subscriptions.v1';
/** The most days one request may ask for. */
export const SUBSCRIPTION_MAX_DAYS = 90;

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((v) => Number.isFinite(Date.parse(v)) && new Date(v).toISOString().startsWith(v), 'Not a calendar date.');
const id = z.string().min(1).max(80).regex(/^[A-Za-z0-9._:-]+$/);
const name = z.string().trim().min(1).max(80);
const amount = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const signed = z.number().int().min(-Number.MAX_SAFE_INTEGER).max(Number.MAX_SAFE_INTEGER);

export const SUBSCRIPTION_NUMBERS = [
  'accounts', 'subscriptions', 'annualizedMinor', 'capacity', 'atRiskAccounts', 'atRiskAnnualizedMinor',
  'collectedMinor', 'refundedMinor', 'taxMinor', 'disputedMinor',
  'newAccounts', 'returnedAccounts', 'lostAccounts', 'valueIncreases', 'valueDecreases', 'failedRenewals',
] as const;
export type SubscriptionNumbers = Record<(typeof SUBSCRIPTION_NUMBERS)[number], number>;

const rowSchema = z.object({
  date,
  /** Null for the whole company. */
  product: id.nullable(),
  /** Null for the whole product. */
  plan: id.nullable(),
  ...(Object.fromEntries(SUBSCRIPTION_NUMBERS.map((key) => [key, (key === 'taxMinor' ? signed : amount).default(0)])) as unknown as Record<(typeof SUBSCRIPTION_NUMBERS)[number], z.ZodDefault<z.ZodNumber>>),
});
export type SubscriptionRow = z.infer<typeof rowSchema>;

const twoDecimals = (currency: string) => {
  try { return new Intl.NumberFormat('en-US', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits === 2; }
  catch { return false; }
};

const rowKey = (r: { date: string; product: string | null; plan: string | null }) => `${r.date}|${r.product ?? ''}|${r.plan ?? ''}`;

export const subscriptionReportSchema = z.object({
  schema: z.literal(SUBSCRIPTION_SCHEMA),
  source: z.object({ id, name, environment: z.enum(['live', 'test']) }),
  currency: z.string().regex(/^[A-Z]{3}$/).refine(twoDecimals, 'Only currencies with two decimals are supported.'),
  generatedAt: z.string().datetime({ offset: true }),
  /** Completed UTC days the source vouches for. A covered day without rows is a real zero. */
  coverage: z.object({ from: date, to: date }).nullable(),
  products: z.array(z.object({ id, name, capacityUnit: name.optional() })).max(50),
  plans: z.array(z.object({ id, product: id, name, interval: z.enum(['day', 'week', 'month', 'year']), intervalCount: z.number().int().min(1).max(36), capacity: amount.optional() })).max(500),
  rows: z.array(rowSchema).max(20_000),
  current: z.object({
    complimentary: z.array(z.object({ product: id, accounts: amount })).max(50).default([]),
    scheduledCancellations: amount.default(0),
    scheduledCancellationAnnualizedMinor: amount.default(0),
  }).default({}),
  warnings: z.array(z.string().trim().min(1).max(300)).max(20).default([]),
}).superRefine((report, ctx) => {
  const fail = (message: string) => ctx.addIssue({ code: z.ZodIssueCode.custom, message });
  const { coverage, rows } = report;
  if (coverage && coverage.from > coverage.to) return fail('Coverage ends before it starts.');
  const byKey = new Map(rows.map((r) => [rowKey(r), r]));
  if (byKey.size !== rows.length) return fail('The same day, product and plan appears twice.');
  const products = new Set(report.products.map((p) => p.id));
  const children = new Map<string, SubscriptionRow[]>();
  for (const row of rows) {
    if (!coverage || row.date < coverage.from || row.date > coverage.to) return fail(`${row.date} is outside the reported coverage.`);
    if (row.plan !== null && row.product === null) return fail('A plan row needs its product.');
    if (row.product === null) continue;
    if (!products.has(row.product)) return fail(`Product ${row.product} is not listed.`);
    const parent = rowKey(row.plan === null ? { ...row, product: null } : { ...row, plan: null });
    if (!byKey.has(parent)) return fail(`${row.date} has a breakdown without its total.`);
    children.set(parent, [...(children.get(parent) ?? []), row]);
  }
  // Money and contracts add up exactly; people can hold several products, so they only have bounds.
  for (const [key, parts] of children) {
    const total = byKey.get(key)!;
    for (const field of ['subscriptions', 'annualizedMinor', 'atRiskAnnualizedMinor', 'collectedMinor', 'refundedMinor', 'taxMinor', 'disputedMinor'] as const) {
      if (parts.reduce((n, r) => n + r[field], 0) !== total[field]) return fail(`${total.date}: ${field} does not add up to its total.`);
    }
    const people = parts.map((r) => r.accounts);
    if (total.accounts > people.reduce((n, v) => n + v, 0) || total.accounts < Math.max(...people)) return fail(`${total.date}: accounts do not fit their breakdown.`);
  }
  for (const row of rows) if (row.accounts > row.subscriptions) return fail(`${row.date}: more paying accounts than subscriptions.`);
});
export type SubscriptionReport = z.infer<typeof subscriptionReportSchema>;

/** "https://example.com/base TOKEN": the address and token saved together as one credential. */
export function parseSubscriptionCredential(credential: string): { base: string; token: string } | null {
  const parts = credential.trim().split(/\s+/);
  if (parts.length !== 2 || !/^[\x21-\x7e]{16,400}$/.test(parts[1])) return null;
  try {
    const url = new URL(parts[0]);
    if (url.protocol !== 'https:' || url.search || url.hash || url.username || url.password) return null;
    return { base: url.href.replace(/\/+$/, ''), token: parts[1] };
  } catch { return null; }
}
