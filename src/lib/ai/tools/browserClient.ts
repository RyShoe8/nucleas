import { assertSafePublicHttpsUrl } from '@/lib/ai/tools/ssrf';
import { browserWorker } from '@/lib/ai/tools/browserWorker';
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

type WorkerCallOptions = { signal?: AbortSignal; fetcher?: typeof fetch; timeoutMs?: number };

/** One JSON request to the browser worker, cancelled with the caller or after the time limit. Fails closed when the worker is unset. */
async function postToWorker<T>(path: string, body: Record<string, unknown>, options: WorkerCallOptions, read: (response: Response) => Promise<T>): Promise<T> {
  const worker = browserWorker();
  if (!worker) throw new Error('Browser worker is not configured (set NUCLEAS_BROWSER_WORKER_URL and NUCLEAS_BROWSER_WORKER_SECRET).');
  if (options.signal?.aborted) throw new Error('Browser request cancelled.');
  const controller = new AbortController();
  const cancel = () => controller.abort();
  options.signal?.addEventListener('abort', cancel, { once: true });
  const timeout = setTimeout(cancel, options.timeoutMs ?? 45_000);
  try {
    return await read(await (options.fetcher ?? fetch)(assertSafePublicHttpsUrl(`${worker.url}${path}`), {
      method: 'POST',
      redirect: 'error',
      cache: 'no-store',
      signal: controller.signal,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${worker.secret}` },
      body: JSON.stringify(body),
    }));
  } finally {
    clearTimeout(timeout);
    options.signal?.removeEventListener('abort', cancel);
  }
}

/** The worker's JSON answer, or `refused` when it did not accept the request. */
const answer = <T>(refused: string) => async (response: Response): Promise<T> => {
  if (response.ok) return (await response.json()) as T;
  await response.body?.cancel();
  throw new Error(refused);
};

/** Call the optional Playwright browser worker. Fail closed when unset. */
export async function browserNavigate(
  rawUrl: string,
  options: WorkerCallOptions = {}
): Promise<BrowserNavigateResult> {
  const target = assertSafePublicHttpsUrl(rawUrl);
  const body = await postToWorker('/navigate', { url: target.toString(), maxChars: 20000 }, options,
    answer<{ url?: string; title?: string | null; text?: string; html?: string; images?: unknown; links?: unknown }>('Browser worker rejected the navigate request.'));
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
}

export type BrowserFetchResult = { url: string; status: number; contentType: string; body: string };

/**
 * The raw document at a URL as the browser worker's machine receives it. For pages and sitemaps that refuse requests
 * from Nucleas's own servers. Fails closed when the worker is unset or does not have this endpoint yet.
 */
export async function browserFetch(rawUrl: string, options: WorkerCallOptions = {}): Promise<BrowserFetchResult> {
  const target = assertSafePublicHttpsUrl(rawUrl);
  const body = await postToWorker('/fetch', { url: target.toString() }, options,
    answer<{ url?: unknown; status?: unknown; contentType?: unknown; body?: unknown }>('Browser worker could not fetch the page.'));
  if (typeof body.body !== 'string' || typeof body.status !== 'number') throw new Error('Browser worker sent an unreadable answer.');
  return { url: typeof body.url === 'string' ? body.url : target.toString(), status: body.status, contentType: typeof body.contentType === 'string' ? body.contentType : '', body: body.body };
}

export type BrowserObserveResult = { url: string; title: string | null; loggedIn: boolean; text: string; note: string };

/**
 * Open one page of a company's own site with its captured admin session (read-only) through the browser
 * worker. The worker never returns the cookies; nothing here logs the request body.
 */
export async function browserObserve(
  input: { baseUrl: string; url: string; cookies: unknown[]; maxChars?: number },
  options: WorkerCallOptions = {}
): Promise<BrowserObserveResult> {
  const base = assertSafePublicHttpsUrl(input.baseUrl);
  const target = assertSafePublicHttpsUrl(input.url);
  if (base.origin !== target.origin) throw new Error('The page is outside the admin account’s site.');
  const body = await postToWorker('/observe', { baseUrl: base.origin, url: target.toString(), cookies: input.cookies, maxChars: Math.min(40000, Math.max(1000, input.maxChars ?? 20000)) },
    { ...options, timeoutMs: options.timeoutMs ?? 60_000 },
    answer<{ url?: string; title?: string | null; loggedIn?: boolean; text?: string; note?: string }>('The browser worker could not open the page with the admin session (is it up to date?).'));
  return {
    url: typeof body.url === 'string' ? body.url : target.toString(),
    title: typeof body.title === 'string' ? body.title.slice(0, 200) : null,
    loggedIn: body.loggedIn === true,
    text: typeof body.text === 'string' ? body.text.slice(0, 40000) : '',
    note: typeof body.note === 'string' ? body.note.slice(0, 300) : '',
  };
}

/**
 * A call to the browser worker's interactive login (/login/*). Errors carry the worker's own short message
 * (timeouts, bad input); nothing from the page is included, and no request body is logged.
 */
export class BrowserWorkerError extends Error {
  constructor(message: string, readonly status: number) { super(message); this.name = 'BrowserWorkerError'; }
}

export async function browserWorkerCall<T>(path: '/signature/capture' | '/login/start' | '/login/frame' | '/login/input' | '/login/finish' | '/login/cancel' | '/admin/inspect' | '/admin/fill' | '/admin/intake' | '/submissions/listing', body: Record<string, unknown>, options: WorkerCallOptions = {}): Promise<T> {
  return postToWorker(path, body, { ...options, timeoutMs: options.timeoutMs ?? 40_000 }, async (response) => {
    const parsed = (await response.json().catch(() => ({}))) as T & { error?: string };
    if (!response.ok) throw new BrowserWorkerError(typeof parsed.error === 'string' ? parsed.error : 'The browser worker could not do that (is it up to date?).', response.status);
    return parsed;
  });
}
