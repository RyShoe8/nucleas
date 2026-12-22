import type { ConfirmedUnderstanding } from '@/lib/jobs/designer';

/** How finished runs are treated, chosen with the one approval. Anything else means it was not approved up front. */
export const completionChoice = (raw: unknown): 'review' | 'automatic' | undefined => (raw === 'review' || raw === 'automatic' ? raw : undefined);

/** The understanding the person confirmed (from /api/os/jobs/understand), bounded; anything malformed is dropped. */
export function confirmedUnderstanding(raw: unknown): ConfirmedUnderstanding | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const o = raw as Record<string, unknown>;
  const str = (v: unknown, max: number) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined);
  const needs = Array.isArray(o.needs)
    ? o.needs.slice(0, 10).flatMap((n) => {
        const r = n && typeof n === 'object' ? (n as Record<string, unknown>) : {};
        const label = str(r.label, 160);
        return label ? [{ label, status: str(r.status, 20) ?? 'action', detail: str(r.detail, 300) }] : [];
      })
    : undefined;
  const out: ConfirmedUnderstanding = { kind: str(o.kind, 40), summary: str(o.summary, 600), brief: str(o.brief, 3000), needs };
  return out.summary || out.brief ? out : undefined;
}
