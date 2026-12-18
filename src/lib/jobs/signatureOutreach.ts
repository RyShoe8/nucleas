import { put } from '@vercel/blob';
import { browserNavigate, browserWorkerCall } from '@/lib/ai/tools/browserClient';
import { assertSafePublicHttpsUrl } from '@/lib/ai/tools/ssrf';
import { conceptProblem, officialPublishingHosts } from './signatureQualification';
import { getAppBaseUrl } from '@/lib/utils/appBaseUrl';

export const SIGNATURE_SCREENSHOT_PATH = /^signature-concepts\/[\w-]+\/[\w-]+\/[a-f\d]{24}\.jpg$/;
export const isSignatureScreenshot = (bytes: Buffer) => bytes.length > 2 && bytes.length <= 2_000_000 && bytes[0] === 255 && bytes[1] === 216;

/** Vercel stores directly; the VPS research worker has no Blob token, so it asks the app to store the file. */
async function storeScreenshot(path: string, bytes: Buffer): Promise<string> {
  if (process.env.BLOB_READ_WRITE_TOKEN?.trim()) return (await put(path, bytes, { access: 'public', contentType: 'image/jpeg', addRandomSuffix: true })).url;
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret) throw new Error('Screenshot storage is not configured.');
  const response = await fetch(`${getAppBaseUrl()}/api/internal/signature-screenshot?path=${encodeURIComponent(path)}`, {
    method: 'POST', headers: { Authorization: `Bearer ${secret}`, 'Content-Type': 'image/jpeg' }, body: new Uint8Array(bytes), signal: AbortSignal.timeout(30_000),
  });
  const body = await response.json().catch(() => ({})) as { url?: string };
  if (!response.ok || !body.url) throw new Error(`The signature screenshot could not be stored (HTTP ${response.status}).`);
  return body.url;
}

export async function captureOutreach(values: Record<string, unknown>, sources: string[], path: string) {
  const read = (key: string) => String(values[key] ?? '').trim();
  const website = assertSafePublicHttpsUrl(read('website'));
  const host = (url: URL) => url.hostname.toLowerCase().replace(/^www\./, '');
  const cited = (url: URL) => sources.some(s => s.replace(/\/$/, '') === url.href.replace(/\/$/, ''));
  // A named person and an email are optional: they are rechecked here only when the concept prints them.
  const person = read('person_source') ? assertSafePublicHttpsUrl(read('person_source')) : null;
  if (person && (host(website) !== host(person) || !cited(person))) throw new Error('The person needs a cited official team page.');
  const contact = read('contact_source') ? assertSafePublicHttpsUrl(read('contact_source')) : null;
  if (contact && host(contact) !== host(website)) throw new Error('Cite the official contact page.');
  const pages = new Map<string, ReturnType<typeof browserNavigate>>();
  const open = (url: string) => {
    if (!pages.has(url)) pages.set(url, browserNavigate(url));
    return pages.get(url)!;
  };
  const [contactPage, homepage, teamPage] = await Promise.all([open((contact ?? website).href), open(website.href), person ? open(person.href) : null]);
  if (teamPage && host(new URL(teamPage.url)) !== host(website)) throw new Error('The person needs a cited official team page.');
  if (host(new URL(contactPage.url)) !== host(website)) throw new Error('Cite the official contact page.');
  const problem = conceptProblem(values, {
    home: { links: homepage.links, whole: homepage.plainText || homepage.text },
    person: { whole: teamPage ? teamPage.plainText || teamPage.text : '' },
    contact: { whole: contactPage.plainText || contactPage.text },
  });
  if (problem) throw new Error(problem);
  const feed = read('feed');
  if (feed && host(assertSafePublicHttpsUrl(feed)) !== host(website) && !homepage.links.includes(feed) && !(await officialPublishingHosts(website.href)).has(host(new URL(feed)))) throw new Error('Choose a first-party feed or one linked from the official site.');
  const destination = assertSafePublicHttpsUrl(read('cta_url'));
  if (!sources.some(s => s.replace(/\/$/, '') === destination.href.replace(/\/$/, ''))) throw new Error('Cite the working destination for the secondary CTA.');
  const concept = Object.fromEntries(['company','website','first_name','last_name','role','email','feed','logo','primary_color','secondary_color','social','preset','cta_type','cta_label','cta_url'].map(key => [key, read(key)]));
  const { jpeg, headline } = await browserWorkerCall<{ jpeg: string; headline: string }>('/signature/capture', concept, { timeoutMs: 55000 });
  values.latest_article = headline;
  const bytes = Buffer.from(jpeg, 'base64');
  if (!isSignatureScreenshot(bytes)) throw new Error('The worker did not return a signature screenshot.');
  return storeScreenshot(path, bytes);
}
