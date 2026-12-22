/** A list a model or a person wrote as an array, or as text split by commas or lines. */
export const strings = (value: unknown): string[] => (Array.isArray(value) ? value : String(value ?? '').split(/[,\n]/)).map(String).map((item) => item.trim()).filter(Boolean).slice(0, 100);

/** Priority pages from a model's answer or its JSON text, dropping any without a web address. */
export function pages(value: unknown): { url: string; purpose: string; keywords: string[] }[] {
  let raw = value;
  if (typeof raw === 'string') { try { raw = JSON.parse(raw); } catch { return []; } }
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((row) => {
    if (!row || typeof row !== 'object') return [];
    const item = row as Record<string, unknown>;
    try {
      const url = new URL(String(item.url ?? ''));
      if (!['http:', 'https:'].includes(url.protocol)) return [];
      return [{ url: url.toString(), purpose: String(item.purpose ?? '').slice(0, 500), keywords: strings(item.keywords).slice(0, 30) }];
    } catch { return []; }
  }).slice(0, 50);
}
