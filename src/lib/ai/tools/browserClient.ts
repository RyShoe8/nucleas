import { assertSafePublicHttpsUrl } from '@/lib/ai/tools/ssrf';
import { isBrowserWorkerConfigured } from '@/lib/ai/tools/browseRouter';
import { htmlToMarkdown } from '@/lib/ai/tools/htmlToMarkdown';

export type BrowserNavigateResult = {
  url: string;
  title: string | null;
  text: string;
  note: string;
  /** Absolute https image URLs discovered on the page (og:image, content imgs). */
  images: string[];
  /** Public HTTPS links found in rendered anchors. */
  links: string[];
  /** The page's whole text with no markdown or length cap, for checking what a page really says. Not for sending to a model. */
  plainText: string;
};

/** A page's readable text from its HTML, keeping email addresses that only appear in mailto links. */
export function plainPageText(html: string): string {
  const mail = [...html.matchAll(/href=["']mailto:([^"'?]+)/gi)].map((match) => match[1]);
  // A page often shows "2 days ago" and keeps the real date in its time tag.
  const dates = [...html.matchAll(/<time\b[^>]*\bdatetime=["']([^"']+)/gi)].map((match) => match[1]);
  const text = html
    .replace(/<(script|style|noscript|template)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&').replace(/&#0?39;|&apos;|&rsquo;|&lsquo;/gi, "'").replace(/&quot;|&ldquo;|&rdquo;/gi, '"').replace(/&lt;/gi, '<').replace(/&gt;/gi, '>');
  return [text, ...mail, ...dates].join(' ').replace(/\s+/g, ' ').trim();
}

function sanitizeHttpsList(raw: unknown, limit: number): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const url = item.trim();
    if (!/^https:\/\//i.test(url)) continue;
    const key = url.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(url.slice(0, 4000));
    if (out.length >= limit) break;
  }
  return out;
}

/** Call the optional Playwright browser worker. Fail closed when unset. */
export async function browserNavigate(
  rawUrl: string,
  options: { signal?: AbortSignal; fetcher?: typeof fetch } = {}
): Promise<BrowserNavigateResult> {
  if (!isBrowserWorkerConfigured()) {
    throw new Error(
      'Browser worker is not configured (set NUCLEAS_BROWSER_WORKER_URL and NUCLEAS_BROWSER_WORKER_SECRET). Use web_fetch instead.'
    );
  }
  const target = assertSafePublicHttpsUrl(rawUrl);
  const workerBase = process.env.NUCLEAS_BROWSER_WORKER_URL!.replace(/\/+$/, '');
  const workerUrl = assertSafePublicHttpsUrl(`${workerBase}/navigate`);
  const secret = process.env.NUCLEAS_BROWSER_WORKER_SECRET!.trim();
  const controller = new AbortController();
  const cancel = () => controller.abort();
  if (options.signal?.aborted) throw new Error('Browser navigate cancelled.');
  options.signal?.addEventListener('abort', cancel, { once: true });
  const timeout = setTimeout(cancel, 45000);
  try {
    const response = await (options.fetcher ?? fetch)(workerUrl, {
      method: 'POST',
      redirect: 'error',
      cache: 'no-store',
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${secret}`,
      },
      body: JSON.stringify({ url: target.toString(), maxChars: 20000 }),
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error('Browser worker rejected the navigate request.');
    }
    const body = (await response.json()) as {
      url?: string;
      title?: string | null;
      text?: string;
      html?: string;
      images?: unknown;
      links?: unknown;
    };
    const finalUrl = typeof body.url === 'string' ? body.url : target.toString();
    let markdown = '';
    if (typeof body.html === 'string' && body.html) {
      try {
        markdown = htmlToMarkdown(body.html, { baseUrl: finalUrl, maxChars: 12000 });
      } catch {
        // Older workers send only text; so does a failed conversion.
      }
    }
    return {
      url: finalUrl,
      title: typeof body.title === 'string' ? body.title.slice(0, 200) : null,
      text: markdown || (typeof body.text === 'string' ? body.text.slice(0, 12000) : ''),
      note: 'Rendered via Playwright browser worker.',
      images: sanitizeHttpsList(body.images, 12),
      links: sanitizeHttpsList(body.links, 500),
      plainText: [typeof body.text === 'string' ? body.text : '', typeof body.html === 'string' ? plainPageText(body.html) : ''].join(' ').trim(),
    };
  } finally {
    clearTimeout(timeout);
    options.signal?.removeEventListener('abort', cancel);
  }
}

export type BrowserFetchResult = { url: string; status: number; contentType: string; body: string };

/**
 * The raw document at a URL as the browser worker's machine receives it. For pages and sitemaps that refuse requests
 * from Nucleas's own servers. Fails closed when the worker is unset or does not have this endpoint yet.
 */
export async function browserFetch(rawUrl: string, options: { signal?: AbortSignal; fetcher?: typeof fetch } = {}): Promise<BrowserFetchResult> {
  if (!isBrowserWorkerConfigured()) throw new Error('Browser worker is not configured.');
  const target = assertSafePublicHttpsUrl(rawUrl);
  const workerUrl = assertSafePublicHttpsUrl(`${process.env.NUCLEAS_BROWSER_WORKER_URL!.replace(/\/+$/, '')}/fetch`);
  const controller = new AbortController();
  const cancel = () => controller.abort();
  if (options.signal?.aborted) throw new Error('Browser fetch cancelled.');
  options.signal?.addEventListener('abort', cancel, { once: true });
  const timeout = setTimeout(cancel, 45000);
  try {
    const response = await (options.fetcher ?? fetch)(workerUrl, {
      method: 'POST',
      redirect: 'error',
      cache: 'no-store',
      signal: controller.signal,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${process.env.NUCLEAS_BROWSER_WORKER_SECRET!.trim()}` },
      body: JSON.stringify({ url: target.toString() }),
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error('Browser worker could not fetch the page.');
    }
    const body = (await response.json()) as { url?: unknown; status?: unknown; contentType?: unknown; body?: unknown };
    if (typeof body.body !== 'string' || typeof body.status !== 'number') throw new Error('Browser worker sent an unreadable answer.');
    return { url: typeof body.url === 'string' ? body.url : target.toString(), status: body.status, contentType: typeof body.contentType === 'string' ? body.contentType : '', body: body.body };
  } finally {
    clearTimeout(timeout);
    options.signal?.removeEventListener('abort', cancel);
  }
}

export type BrowserObserveResult = { url: string; title: string | null; loggedIn: boolean; text: string; note: string };

/**
 * Open one page of a company's own site with its captured admin session (read-only) through the browser
 * worker. The worker never returns the cookies; nothing here logs the request body.
 */
export async function browserObserve(
  input: { baseUrl: string; url: string; cookies: unknown[]; maxChars?: number },
  options: { signal?: AbortSignal; fetcher?: typeof fetch; timeoutMs?: number } = {}
): Promise<BrowserObserveResult> {
  if (!isBrowserWorkerConfigured()) {
    throw new Error('Browser worker is not configured (set NUCLEAS_BROWSER_WORKER_URL and NUCLEAS_BROWSER_WORKER_SECRET).');
  }
  const base = assertSafePublicHttpsUrl(input.baseUrl);
  const target = assertSafePublicHttpsUrl(input.url);
  if (base.origin !== target.origin) throw new Error('The page is outside the admin account’s site.');
  const workerBase = process.env.NUCLEAS_BROWSER_WORKER_URL!.replace(/\/+$/, '');
  const workerUrl = assertSafePublicHttpsUrl(`${workerBase}/observe`);
  const secret = process.env.NUCLEAS_BROWSER_WORKER_SECRET!.trim();
  const controller = new AbortController();
  const cancel = () => controller.abort();
  if (options.signal?.aborted) throw new Error('Browser observe cancelled.');
  options.signal?.addEventListener('abort', cancel, { once: true });
  const timeout = setTimeout(cancel, options.timeoutMs ?? 60000);
  try {
    const response = await (options.fetcher ?? fetch)(workerUrl, {
      method: 'POST',
      redirect: 'error',
      cache: 'no-store',
      signal: controller.signal,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${secret}` },
      body: JSON.stringify({ baseUrl: base.origin, url: target.toString(), cookies: input.cookies, maxChars: Math.min(40000, Math.max(1000, input.maxChars ?? 20000)) }),
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error('The browser worker could not open the page with the admin session (is it up to date?).');
    }
    const body = (await response.json()) as { url?: string; title?: string | null; loggedIn?: boolean; text?: string; note?: string };
    return {
      url: typeof body.url === 'string' ? body.url : target.toString(),
      title: typeof body.title === 'string' ? body.title.slice(0, 200) : null,
      loggedIn: body.loggedIn === true,
      text: typeof body.text === 'string' ? body.text.slice(0, 40000) : '',
      note: typeof body.note === 'string' ? body.note.slice(0, 300) : '',
    };
  } finally {
    clearTimeout(timeout);
    options.signal?.removeEventListener('abort', cancel);
  }
}

/**
 * A call to the browser worker's interactive login (/login/*). Errors carry the worker's own short message
 * (timeouts, bad input); nothing from the page is included, and no request body is logged.
 */
export class BrowserWorkerError extends Error {
  constructor(message: string, readonly status: number) { super(message); this.name = 'BrowserWorkerError'; }
}

export async function browserWorkerCall<T>(path: '/signature/capture' | '/login/start' | '/login/frame' | '/login/input' | '/login/finish' | '/login/cancel' | '/admin/inspect' | '/admin/fill' | '/admin/intake' | '/submissions/listing', body: Record<string, unknown>, options: { signal?: AbortSignal; fetcher?: typeof fetch; timeoutMs?: number } = {}): Promise<T> {
  if (!isBrowserWorkerConfigured()) throw new Error('Browser worker is not configured.');
  const workerUrl = assertSafePublicHttpsUrl(`${process.env.NUCLEAS_BROWSER_WORKER_URL!.replace(/\/+$/, '')}${path}`);
  const controller = new AbortController();
  const cancel = () => controller.abort();
  options.signal?.addEventListener('abort', cancel, { once: true });
  const timeout = setTimeout(cancel, options.timeoutMs ?? 40000);
  try {
    const response = await (options.fetcher ?? fetch)(workerUrl, {
      method: 'POST',
      redirect: 'error',
      cache: 'no-store',
      signal: controller.signal,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${process.env.NUCLEAS_BROWSER_WORKER_SECRET!.trim()}` },
      body: JSON.stringify(body),
    });
    const parsed = (await response.json().catch(() => ({}))) as T & { error?: string };
    if (!response.ok) throw new BrowserWorkerError(typeof parsed.error === 'string' ? parsed.error : 'The browser worker could not do that (is it up to date?).', response.status);
    return parsed;
  } finally {
    clearTimeout(timeout);
    options.signal?.removeEventListener('abort', cancel);
  }
}
