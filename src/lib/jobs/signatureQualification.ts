import { z } from 'zod';
import { browserFetch, browserNavigate } from '@/lib/ai/tools/browserClient';
import { fetchPublicText } from '@/lib/publishing/fetchPublic';
import { assertSafePublicHttpsUrl } from '@/lib/ai/tools/ssrf';

export const prospectQualification = z.object({
    team_size: z.number().int().min(1).max(25),
    team_source: z.string().url(),
    team_quote: z.string().min(10).max(1000),
    growth_source: z.string().url(),
    growth_quote: z.string().min(30).max(1000),
    growth_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    website: z.string().url(),
    social: z.string().regex(/^https:\/\/bsky\.app\/profile\/[\w.-]+\/?$/, 'Use the company Bluesky profile.'),
});

const NOT_A_PUBLICATION = new Set(['www', 'cdn', 'open', 'on', 'app', 'help', 'support', 'blog']);

/** Hosted blogs a page refers to by their own address, like company.substack.com. A shared host on its own proves nothing. */
export function publishingHostsIn(html: string): Set<string> {
    const hosts = new Set<string>();
    for (const match of html.matchAll(/\b([a-z0-9][a-z0-9-]*)\.(substack\.com|ghost\.io|beehiiv\.com|medium\.com|tumblr\.com|wordpress\.com|blogspot\.com|buttondown\.email)\b/gi)) {
        if (!NOT_A_PUBLICATION.has(match[1].toLowerCase())) hosts.add(match[0].toLowerCase());
    }
    return hosts;
}

/**
 * A company's own hosted blog counts as its official site when its homepage points to that exact address. News coverage
 * and other sites a homepage links to never count. Raw HTML is read because such blogs are often embedded, not linked.
 */
export async function officialPublishingHosts(website: string): Promise<Set<string>> {
    try {
        return publishingHostsIn((await browserFetch(website)).body);
    } catch (error) {
        console.warn('[signature] could not read the homepage for its hosted blog', error instanceof Error ? error.message : 'unknown');
        return new Set();
    }
}

/** Whether a page really contains a quote. Words must match in order; quote marks, dashes and formatting differences do not matter. */
export function quoteOnPage(pageText: string, quote: string): boolean {
    const words = (text: string) => ` ${text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `;
    // Fetch tools show pages as markdown, so a quote can carry a link's address, which is not on the page as text.
    const wanted = words(quote.replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1'));
    return wanted.trim().length > 0 && words(pageText).includes(wanted);
}

const TITLE = /\b(?:co-?founder(?:\s*(?:&|and)\s*(?:CEO|CTO|COO|president))?|founder(?:\s*(?:&|and)\s*(?:CEO|CTO|COO|president))?|chief [a-z]+ officer|CEO|CTO|COO|CFO|CMO|president|owner|managing director|(?:creative |design |art |technical )?director|head of [a-z]+|editor(?:-in-chief)?|publisher|managing partner|partner|creator|maintainer)\b/i;

/**
 * The role to print in the signature, in the page's own words. A role the page shows verbatim is kept. Otherwise a job
 * title written within a sentence of the person's name is used, and when the page gives none the role is left blank:
 * a signature without a title is better than a run that fails over a paraphrase like "runs Buttondown".
 */
export function settledRole(pageText: string, firstName: string, lastName: string, role: string): string {
    if (role.trim() && quoteOnPage(pageText, role)) return role.trim();
    const text = pageText.replace(/\s+/g, ' ');
    const name = `${firstName} ${lastName}`.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s+');
    if (!firstName.trim() || !lastName.trim()) return '';
    for (const match of text.matchAll(new RegExp(name, 'gi'))) {
        const start = match.index ?? 0;
        // Stay within the sentence: a title in the next one may belong to someone else.
        const before = text.slice(Math.max(0, start - 60), start).split(/[.!?]\s/).pop() ?? '';
        const after = text.slice(start + match[0].length, start + match[0].length + 100).split(/[.!?](?:\s|$)/)[0];
        const found = TITLE.exec(after) ?? TITLE.exec(before);
        if (found) return found[0].charAt(0).toUpperCase() + found[0].slice(1);
    }
    return '';
}

const NOT_A_LOGO = /hero|illustration|banner|background|screenshot|photo|avatar|cover|og[-_]?image|twitter|social|thumb/i;
const LOGO_WORDS = /logo|brand|wordmark|symbol|mark\b|mark[-_.]|icon/i;

/** Whether an image's address reads as this company's logo. Being an image is not enough: a hero illustration would make a wrong signature. */
export function looksLikeLogo(url: string, company: string): boolean {
    let file: string;
    try { file = decodeURIComponent(new URL(url).pathname.split('/').pop() ?? ''); } catch { return false; }
    if (NOT_A_LOGO.test(file)) return false;
    const name = company.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter((word) => word.length > 2);
    return LOGO_WORDS.test(file) || name.some((word) => file.toLowerCase().includes(word));
}

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];

/** Whether a page shows this date in a common form. */
export function dateOnPage(pageText: string, iso: string): boolean {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
    if (!match) return false;
    const [, year, month, day] = match;
    const text = pageText.toLowerCase();
    if (text.includes(iso)) return true;
    const long = MONTHS[Number(month) - 1];
    if (!long) return false;
    const d = String(Number(day));
    const names = [long, long.slice(0, 3)].map((name) => `${name}\\.?`).join('|');
    return new RegExp(`\\b(?:${names})\\s+0?${d}(?:st|nd|rd|th)?,?\\s+${year}\\b|\\b0?${d}(?:st|nd|rd|th)?\\s+(?:of\\s+)?(?:${names}),?\\s+${year}\\b|\\b0?${Number(month)}/0?${d}/${year}\\b`).test(text);
}

/** A post's dashes read as machine-written, and most company Voices rule them out. */
export function tidyPost(post: string): string {
    return post.replace(/\s*[\u2014\u2013]\s*/g, ', ');
}

/** A worker can no longer say colors are missing once Nucleas has read them from the logo, or the record contradicts itself. */
export function withoutColorGaps(gaps: string[], colorsFilled: boolean): string[] {
    return colorsFilled ? gaps.filter(gap => !/\b(?:colou?rs?|hex)\b/i.test(gap)) : gaps;
}

const GAP_ALIASES: Record<string, string> = { cta_text: 'cta_label', accent_color: 'secondary_color', team_evidence: 'team_quote', growth_evidence: 'growth_quote' };

/**
 * Workers often keep an earlier attempt's "could not find" list after they find those fields, so a gap that names a
 * field the record now fills is dropped. A gap that names no field, or an empty one, stays.
 */
export function withoutFilledGaps(gaps: string[], values: Record<string, unknown>): string[] {
    const filled = (key: string) => {
        const value = values[GAP_ALIASES[key] ?? key];
        return value !== undefined && value !== null && String(value).trim() !== '';
    };
    return gaps
        .flatMap(gap => gap.split(';').map(part => part.trim()).filter(Boolean))
        .filter(gap => {
            const key = /^([a-z][a-z0-9]*(?:_[a-z0-9]+)+|[a-z]+)\b/.exec(gap)?.[1];
            return !key || !(key in values || key in GAP_ALIASES) || !filled(key);
        });
}

/** How many articles a feed holds, or null when what came back is not a feed at all. */
export function feedEntries(text: string): number | null {
    if (!/<(?:rss|feed|rdf:RDF)[\s>]/i.test(text)) return null;
    return (text.match(/<(?:item|entry)[\s>]/gi) ?? []).length;
}

async function feedText(feed: string): Promise<string | null> {
    try {
        return (await fetchPublicText(feed, { accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml, */*' })).text;
    } catch {
        // Sites often turn away plain requests. The real browser decides before anything counts against the feed.
    }
    try {
        const page = await browserFetch(feed);
        return page.status >= 200 && page.status < 300 ? page.body : null;
    } catch {
        return null;
    }
}

type ConceptPage = { links?: string[]; whole: string };

/**
 * The checks a record must pass before a signature can be made from it, with each failure naming what to fix and where.
 * They run before review, while there is still a chance to fix them, and again just before the picture is made.
 */
export function conceptProblem(values: Record<string, unknown>, pages: { home: ConceptPage; person: ConceptPage; contact: ConceptPage }, evidenceOnly = false): string | null {
    const read = (key: string) => String(values[key] ?? '').trim();
    for (const key of ['first_name', 'last_name', 'email', 'social', ...(evidenceOnly ? [] : ['post'])]) {
        if (!read(key)) return `Missing ${key}.`;
    }
    const personPage = read('person_source');
    for (const key of ['first_name', 'last_name']) {
        if (!quoteOnPage(pages.person.whole, read(key))) return `The name "${read('first_name')} ${read('last_name')}" is not on ${personPage}. Cite the page that names this person.`;
    }
    if (read('role') && !quoteOnPage(pages.person.whole, read('role'))) return `The role "${read('role')}" is not on ${personPage}. It appears in the signature, so use the words the page itself uses for this person's role.`;
    if (!pages.contact.whole.toLowerCase().includes(read('email').toLowerCase())) return `${read('email')} is not listed on ${read('contact_source')}. Cite the page that lists it, because work email must be publicly listed.`;
    const social = read('social').replace(/\/$/, '').toLowerCase();
    if (!(pages.home.links ?? []).some(link => link.replace(/\/$/, '').toLowerCase() === social)) return `The official homepage must link to this social profile: ${read('social')}.`;
    const handle = /^https:\/\/bsky\.app\/profile\/([\w.-]+)$/.exec(social)?.[1];
    if (evidenceOnly) return null;
    const mentions = read('post').match(/@[a-z0-9_.-]+/gi) ?? [];
    if (!handle || !mentions.some(mention => mention.replace(/[.]$/, '').toLowerCase() === `@${handle}`)) return `The post must tag the verified company profile: @${handle ?? 'its Bluesky handle'}.`;
    if (Array.from(read('post')).length > 300) return 'The Bluesky post is over 300 characters.';
    return null;
}

/** Code decides this, so a model cannot apply a stricter rule than the job's: anything goes unless the quote itself states more than 25. */
export function teamEvidenceProblem(quote: string): string | null {
    const stated = [...quote.matchAll(/(?:team of|staff of)\s+(\d[\d,]*)|(\d[\d,]*)\s*\+?\s*(?:-\s*person|person|people team|employees|staff|team members|teammates|people on)\b/gi)]
        .map(match => Number((match[1] ?? match[2]).replace(/,/g, '')));
    const largest = stated.length ? Math.max(...stated) : 0;
    return largest > 25 ? `The team evidence says ${largest} people, over the limit of 25.` : null;
}

/**
 * A model sometimes calls a past date "in the future" because it reasons from its own training date, not the run's.
 * Code checks the growth date against the real clock, so such a gap is dropped when every date it names has passed.
 */
export function withoutFalseFutureGaps(gaps: string[], today: string): string[] {
    return gaps.filter(gap => {
        if (!/\bfuture\b/i.test(gap)) return true;
        const dates = gap.match(/\b\d{4}-\d{2}-\d{2}\b/g);
        return !dates || dates.some(date => date > today);
    });
}

const NO_FEED_GAP = 'Official blog feed: none verified, so the signature shows the CTA block instead of a latest-article promo.';
const POST_NAMES_BLOG = /\bblog\b|\barticles?\b|\blatest post\b|\bfeed\b/i;

/** Without a feed the record still makes a good concept: the signature shows its CTA, and the gap is noted for review. */
function dropFeed(values: Record<string, unknown>, gaps: string[], reason: string) {
    values.feed = '';
    if (gaps.some(gap => gap.startsWith(NO_FEED_GAP))) return;
    const note = reason ? `${NO_FEED_GAP} ${reason}` : NO_FEED_GAP;
    if (POST_NAMES_BLOG.test(String(values.post ?? ''))) gaps.push(`${note} The post mentions the blog, so edit that line before posting.`);
    else gaps.push(note);
}

/**
 * Open primary evidence before a reviewer decides whether its meaning supports the claims.
 *
 * ESSENTIAL (a failure here retries or fails the run), because a good Bluesky post and signature cannot be made without them:
 * the official website; a Bluesky profile the homepage links to and the post tags; a dated growth announcement from the
 * last year, quoted from the official site; team evidence of 25 or fewer, quoted from the official site; a named person on
 * an official page; a publicly listed work email; a CTA destination; the logo (the signature is rendered from it); and a
 * finished post of 300 characters or fewer with no links.
 *
 * NOT ESSENTIAL (recorded in `gaps`, never a failure): the blog feed, even on a blog-showcase run, and the role.
 *
 * NOT RESEARCH AT ALL: the layout, CTA block, colors and post. Nucleas makes them (`compose`) once the evidence holds,
 * so a prospect is never failed because research did not draft them.
 */
export async function qualifySignatureProspect(values: Record<string, unknown>, sources: string[], excluded: string[], needsBlog: boolean, gaps: string[] = [], compose?: (values: Record<string, unknown>) => Promise<void>) {
    const parsed = prospectQualification.safeParse(values);
    if (!parsed.success) {
        const missing = parsed.error.issues.filter(issue => issue.code === 'invalid_type' && issue.received === 'undefined').map(issue => issue.path.join('.'));
        const invalid = parsed.error.issues.filter(issue => !(issue.code === 'invalid_type' && issue.received === 'undefined')).map(issue => issue.path.join('.') + ': ' + issue.message);
        throw new Error([missing.length ? 'Research omitted required evidence fields: ' + missing.join(', ') + '.' : '', ...invalid].filter(Boolean).join(' '));
    }
    // Checked here, before the pages are opened, so a post with a link gets the retry.
    if (/https?:\/\/|\bwww\.|(?<!@)\btailnote\.io\b/i.test(String(values.post ?? ''))) throw new Error('Leave every link out of the social post. It starts a conversation, and the link can wait until they reply.');
    const candidate = parsed.data;
    const teamProblem = teamEvidenceProblem(candidate.team_quote);
    if (teamProblem) throw new Error(teamProblem);
    if (/\[[^\]]*\]/.test(String(values.post ?? ''))) throw new Error('Write the social post as finished text, with no bracketed placeholders or labels.');
    if (typeof values.logo === 'string' && values.logo && !looksLikeLogo(values.logo, String(values.company ?? values.name ?? ''))) throw new Error(`${values.logo} does not look like the company's logo. Use its actual logo image.`);
    const host = (raw: string) => assertSafePublicHttpsUrl(raw).hostname.toLowerCase().replace(/^www\./, '');
    const domain = host(candidate.website);
    if (excluded.some(raw => {
        const owned = host(raw.startsWith('https://') ? raw : `https://${raw}`);
        return domain === owned || domain.endsWith(`.${owned}`);
    })) throw new Error('Choose an external small company. Owned properties are excluded.');
    const dated = Date.parse(`${candidate.growth_date}T12:00:00Z`);
    if (!Number.isFinite(dated) || dated > Date.now() + 86400000 || dated < Date.now() - 366 * 86400000) throw new Error('Supply a growth announcement from the last year.');
    const evidence = [candidate.team_source, candidate.growth_source, String(values.person_source ?? ''), String(values.contact_source ?? '')].filter(Boolean);
    const official = evidence.some(url => host(url) !== domain) ? await officialPublishingHosts(candidate.website) : new Set<string>();
    const isOfficial = (url: string) => host(url) === domain || official.has(host(url));
    for (const url of [candidate.team_source, candidate.growth_source]) {
        if (!isOfficial(url)) throw new Error('Team and growth evidence must come from the prospect’s official site.');
    }
    const required = ['team_source', 'growth_source', 'person_source', 'contact_source', 'cta_url'];
    for (const key of required) {
        const url = String(values[key] ?? '').trim();
        if (!url) throw new Error(`Missing ${key}.`);
        try { assertSafePublicHttpsUrl(url); } catch { throw new Error(`${key} must be a public https address.`); }
        // The field already names the page, and Nucleas opens it itself, so a missing citation is added rather than failing a good record.
        if (!sources.some(source => source.replace(/\/$/, '') === url.replace(/\/$/, ''))) sources.push(url);
    }
    const urls = [...new Set([candidate.team_source, candidate.growth_source, String(values.person_source), String(values.contact_source), candidate.website])];
    const pages = await Promise.all(urls.map(async url => {
        const page = await browserNavigate(url);
        if (!isOfficial(page.url)) throw new Error('Primary evidence redirected outside the prospect website.');
        return { url, text: page.text, whole: page.plainText || page.text, links: (page.links ?? []) as string[] };
    }));
    for (const [label, url, quote] of [['team', candidate.team_source, candidate.team_quote], ['growth', candidate.growth_source, candidate.growth_quote]]) {
        if (!quoteOnPage(pages.find(page => page.url === url)?.whole ?? '', quote)) throw new Error(`The ${label} quote was not found on ${url}. Copy it exactly as the page shows it, or cite the page it is on. Quote given: "${quote.slice(0, 200)}"`);
    }
    if (!dateOnPage(pages.find(page => page.url === candidate.growth_source)?.whole ?? '', candidate.growth_date)) {
        throw new Error(`The growth date ${candidate.growth_date} was not found on ${candidate.growth_source}. Use the announcement's published date, never today's date as a substitute.`);
    }
    const pageAt = (url: string) => pages.find(page => page.url === url) ?? { whole: '', links: [] as string[] };
    // The role is settled here, in the page's own words or blank, so a paraphrased title never fails the run.
    values.role = settledRole(pageAt(String(values.person_source)).whole, String(values.first_name ?? ''), String(values.last_name ?? ''), String(values.role ?? ''));
    // Checked before anything is made, so a prospect that fails on evidence costs no drafting.
    const evidenceProblem = conceptProblem(values, { home: pageAt(candidate.website), person: pageAt(String(values.person_source)), contact: pageAt(String(values.contact_source)) }, true);
    if (evidenceProblem) throw new Error(evidenceProblem);
    const opened = pages.map(page => `Opened primary source: ${page.url}\n${page.text.slice(0, 6500)}`).join('\n\n');
    const feedNote = await settleFeed(values, sources, gaps, needsBlog, {
        isOfficial, homeLinks: pageAt(candidate.website).links, official, website: candidate.website, host,
    });
    // The evidence holds, so Nucleas now makes the layout, CTA block and post itself, before the finished concept is checked.
    if (compose) await compose(values);
    const problem = conceptProblem(values, { home: pageAt(candidate.website), person: pageAt(String(values.person_source)), contact: pageAt(String(values.contact_source)) });
    if (problem) throw new Error(problem);
    return feedNote ? `${opened}\n\n${feedNote}` : opened;
}

/** Keeps a feed that is the company's own and holds articles, or drops it with a gap. Returns what Nucleas confirmed. */
async function settleFeed(values: Record<string, unknown>, sources: string[], gaps: string[], needsBlog: boolean, site: {
    isOfficial: (url: string) => boolean; homeLinks: string[]; official: Set<string>; website: string; host: (raw: string) => string;
}): Promise<string> {
    const feed = String(values.feed ?? '').trim();
    if (!feed) {
        if (needsBlog) dropFeed(values, gaps, '');
        return '';
    }
    const feedProblem = (() => {
        try { assertSafePublicHttpsUrl(feed); } catch { return `${feed} is not a public https address.`; }
        return null;
    })();
    if (feedProblem) {
        dropFeed(values, gaps, feedProblem);
        return '';
    }
    if (!site.isOfficial(feed) && !site.homeLinks.includes(feed)) {
        const hosted = site.official.size ? site.official : await officialPublishingHosts(site.website);
        if (!hosted.has(site.host(feed))) {
            dropFeed(values, gaps, `${feed} is not on the company's own site.`);
            return '';
        }
    }
    if (!sources.some(source => source.replace(/\/$/, '') === feed.replace(/\/$/, ''))) sources.push(feed);
    const text = await feedText(feed);
    // The signature is rendered from the feed, so one that cannot be read now would fail the picture later.
    if (text === null) {
        dropFeed(values, gaps, `${feed} could not be opened.`);
        return '';
    }
    const entries = feedEntries(text);
    if (!entries) {
        dropFeed(values, gaps, `${feed} is not an RSS or Atom feed with articles in it.`);
        return '';
    }
    return `Nucleas opened the feed ${feed}: it belongs to the company and holds ${entries} articles.`;
}
