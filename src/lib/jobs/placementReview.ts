import { extractJson } from '@/lib/ai/json';

export function readPlacementVerdict(text: string): { verdict: 'pass' | 'fail' | 'unverified'; reason: string; passage?: number } | null {
  const raw = extractJson(text.replace(/<think\b[^>]*>[\s\S]*?(?:<\/think>|$)/gi, ''));
  if (!raw || typeof raw !== 'object') return null;
  const value = raw as Record<string, unknown>;
  if (!['pass', 'fail', 'unverified'].includes(String(value.verdict)) || typeof value.reason !== 'string' || !value.reason.trim()) return null;
  const passage = value.passage;
  return { verdict: value.verdict as 'pass' | 'fail' | 'unverified', reason: value.reason.trim().slice(0, 1000),
    ...(typeof passage === 'number' && Number.isInteger(passage) && passage > 0 ? { passage } : {}) };
}

/** A target must belong to the selected property; similar names/TLDs are not aliases. */
export function linkTargetProblem(target: unknown, propertyHost: string | null): string | null {
  if (!propertyHost) return 'Target page ownership cannot be checked until the company website is configured.';
  try {
    const url = new URL(String(target));
    const host = url.hostname.toLowerCase().replace(/^www\./, '');
    const expected = propertyHost.toLowerCase().replace(/^www\./, '');
    if (['http:', 'https:'].includes(url.protocol) && (host === expected || host.endsWith(`.${expected}`))) return null;
  } catch { /* report the same actionable ownership error */ }
  return `Target page must belong to the configured company website ${propertyHost}; verify its exact URL instead of guessing a domain.`;
}
