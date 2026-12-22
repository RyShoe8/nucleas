import { z } from 'zod';
import { browserFetch, browserNavigate } from '@/lib/ai/tools/browserClient';
import { fetchPublicText } from '@/lib/publishing/fetchPublic';
import { assertSafePublicHttpsUrl } from '@/lib/ai/tools/ssrf';
import { fillBrandColors } from './brandColors';
import { escapeRegExp } from '@/lib/utils/text';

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

/** What a spotlight cannot be made without: the company's own site and the Bluesky profile it links to, which the post tags. */
const essentials = prospectQualification.pick({ website: true, social: true });

const PLACEHOLDER = /^(?:unknown|n\/?a|none|null|undefined|not (?:found|available|provided|listed|verified|stated)|tbd|-+|—)$/i;

/** Models write "unknown" or "N/A" where they mean nothing. Those are removed, so an empty field is never read as a bad one. */
export function withoutPlaceholders(values: Record<string, unknown>): Record<string, unknown> {
    for (const [key, value] of Object.entries(values)) {
        if (value === null || typeof value === 'string' && PLACEHOLDER.test(value.trim())) delete values[key];
    }
    return values;
}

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
    const name = escapeRegExp(`${firstName} ${lastName}`.trim()).replace(/ /g, '\\s+');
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
    for (const key of ['social', ...(evidenceOnly ? [] : ['post'])]) {
        if (!read(key)) return `Missing ${key}.`;
    }
    // A named person and an email are printed only when their pages show them. Without them the signature is the company's.
    const personPage = read('person_source');
    if (personPage) {
        for (const key of ['first_name', 'last_name']) {
            if (read(key) && !quoteOnPage(pages.person.whole, read(key))) return `The name "${read('first_name')} ${read('last_name')}" is not on ${personPage}. Cite the page that names this person.`;
        }
        if (read('role') && !quoteOnPage(pages.person.whole, read('role'))) return `The role "${read('role')}" is not on ${personPage}. It appears in the signature, so use the words the page itself uses for this person's role.`;
    }
    if (read('email') && !pages.contact.whole.toLowerCase().includes(read('email').toLowerCase())) return `${read('email')} is not listed on ${read('contact_source') || 'the cited contact page'}. Cite the page that lists it.`;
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
 * ESSENTIAL (a failure here retries or fails the run), because without them there is nothing to tag or render:
 * the company's official website, not an owned property; a Bluesky profile the homepage links to and the post tags; and a
 * logo (research's, or one Nucleas finds on the homepage). Team evidence that states more than 25 people also fails.
 *
 * SOFT (checked when given, dropped with a note in `gaps` when missing or unproven, never a failure): team size, the growth
 * announcement, the named person and role, the work email, the CTA (the homepage stands in) and the blog feed.
 *
 * NOT RESEARCH AT ALL: the layout, CTA block, colors and post. Nucleas makes them (`compose`) once the essentials hold.
 */
export async function qualifySignatureProspect(values: Record<string, unknown>, sources: string[], excluded: string[], needsBlog: boolean, gaps: string[] = [], compose?: (values: Record<string, unknown>) => Promise<void>) {
    withoutPlaceholders(values);
    const parsed = essentials.safeParse(values);
    if (!parsed.success) {
        const missing = parsed.error.issues.filter(issue => issue.code === 'invalid_type' && issue.received === 'undefined').map(issue => issue.path.join('.'));
        const invalid = parsed.error.issues.filter(issue => !(issue.code === 'invalid_type' && issue.received === 'undefined')).map(issue => issue.path.join('.') + ': ' + issue.message);
        throw new Error([missing.length ? 'Research omitted required fields: ' + missing.join(', ') + '.' : '', ...invalid].filter(Boolean).join(' '));
    }
    // Checked here, before the pages are opened, so a post with a link gets the retry.
    if (/https?:\/\/|\bwww\.|(?<!@)\btailnote\.io\b/i.test(String(values.post ?? ''))) throw new Error('Leave every link out of the social post. It starts a conversation, and the link can wait until they reply.');
    if (/\[[^\]]*\]/.test(String(values.post ?? ''))) throw new Error('Write the social post as finished text, with no bracketed placeholders or labels.');
    const { website } = parsed.data;
    const read = (key: string) => String(values[key] ?? '').trim();
    const teamProblem = read('team_quote') ? teamEvidenceProblem(read('team_quote')) : null;
    if (teamProblem) throw new Error(teamProblem);
    const host = (raw: string) => assertSafePublicHttpsUrl(raw).hostname.toLowerCase().replace(/^www\./, '');
    const domain = host(website);
    if (excluded.some(raw => {
        const owned = host(raw.startsWith('https://') ? raw : `https://${raw}`);
        return domain === owned || domain.endsWith(`.${owned}`);
    })) throw new Error('Choose an external small company. Owned properties are excluded.');
    const safe = (raw: string) => { try { assertSafePublicHttpsUrl(raw); return true; } catch { return false; } };
    const evidence = ['team_source', 'growth_source', 'person_source', 'contact_source'].map(read).filter(url => url && safe(url));
    const official = evidence.some(url => host(url) !== domain) ? await officialPublishingHosts(website) : new Set<string>();
    const isOfficial = (url: string) => safe(url) && (host(url) === domain || official.has(host(url)));
    const drop = (keys: string[], note: string) => {
        for (const key of keys) delete values[key];
        gaps.push(note);
    };
    // Soft evidence from anywhere but the company's own site is dropped, not failed.
    if (read('team_source') && !isOfficial(read('team_source'))) drop(['team_size', 'team_source', 'team_quote'], 'Team size: the cited page is not on the company’s own site, so it was left out.');
    if (read('growth_source') && !isOfficial(read('growth_source'))) drop(['growth_source', 'growth_quote', 'growth_date'], 'Recent news: the cited page is not on the company’s own site, so the post does not rely on it.');
    if (read('person_source') && !isOfficial(read('person_source'))) drop(['person_source', 'first_name', 'last_name', 'role'], 'Named person: the cited page is not on the company’s own site, so the signature is made for the company.');
    if (read('contact_source') && !isOfficial(read('contact_source'))) drop(['contact_source', 'email'], 'Work email: the cited page is not on the company’s own site, so it was left out.');
    const urls = [...new Set([website, ...['team_source', 'growth_source', 'person_source', 'contact_source'].map(read).filter(Boolean)])];
    const pages = (await Promise.all(urls.map(async url => {
        try {
            const page = await browserNavigate(url);
            if (!isOfficial(page.url)) return null;
            return { url, text: page.text, whole: page.plainText || page.text, links: (page.links ?? []) as string[] };
        } catch (error) {
            if (url === website) throw error;
            return null;
        }
    }))).filter((page): page is NonNullable<typeof page> => page !== null);
    const pageAt = (url: string) => pages.find(page => page.url === url) ?? { whole: '', links: [] as string[], text: '' };
    if (!pages.some(page => page.url === website)) throw new Error('The official homepage redirected outside the prospect website.');
    for (const url of urls) {
        if (url !== website && pages.some(page => page.url === url) && !sources.some(source => source.replace(/\/$/, '') === url.replace(/\/$/, ''))) sources.push(url);
    }
    // Team size: kept only when its quote is on its page.
    if (read('team_source') && !quoteOnPage(pageAt(read('team_source')).whole, read('team_quote'))) drop(['team_size', 'team_source', 'team_quote'], 'Team size: not confirmed on the company’s own pages.');
    // Recent news: kept only when it is quoted and dated on the company's own page within the last year.
    if (read('growth_source')) {
        const dated = Date.parse(`${read('growth_date')}T12:00:00Z`);
        const page = pageAt(read('growth_source')).whole;
        const recent = Number.isFinite(dated) && dated <= Date.now() + 86400000 && dated >= Date.now() - 366 * 86400000;
        if (!recent || !quoteOnPage(page, read('growth_quote')) || !dateOnPage(page, read('growth_date'))) {
            drop(['growth_source', 'growth_quote', 'growth_date'], 'Recent news: no dated announcement from the last year was confirmed on the company’s own site, so the post opens with something from their homepage instead.');
        }
    }
    // The named person: kept only when their page names them. Otherwise the signature is made for the company.
    const personPage = pageAt(read('person_source')).whole;
    if (read('person_source') && (!read('first_name') || !quoteOnPage(personPage, read('first_name')) || (read('last_name') && !quoteOnPage(personPage, read('last_name'))))) {
        drop(['person_source', 'first_name', 'last_name', 'role'], 'Named person: not confirmed on the company’s own pages, so the signature is made for the company.');
    }
    if (!read('person_source')) {
        for (const key of ['person_source', 'first_name', 'last_name', 'role']) delete values[key];
        values.first_name = read('company') || domain;
        values.last_name = 'Team';
        if (!gaps.some(gap => gap.startsWith('Named person'))) gaps.push('Named person: none found, so the signature is made for the company.');
    } else {
        // The role is settled here, in the page's own words or blank, so a paraphrased title never fails the run.
        values.role = settledRole(personPage, read('first_name'), read('last_name'), read('role'));
    }
    if (read('email') && !pageAt(read('contact_source') || website).whole.toLowerCase().includes(read('email').toLowerCase())) {
        drop(['email', 'contact_source'], 'Work email: not listed on the company’s own pages, so the signature leaves it out.');
    }
    if (read('email') && !read('contact_source')) values.contact_source = website;
    if (!read('email')) {
        delete values.email;
        if (!gaps.some(gap => gap.startsWith('Work email'))) gaps.push('Work email: none publicly listed, so the signature leaves it out.');
    }
    // Without a CTA of their own, the signature points to their homepage.
    if (!read('cta_url') || !safe(read('cta_url'))) {
        values.cta_url = website;
        values.cta_label = `Visit ${read('company') || domain}`.slice(0, 40);
    }
    if (!sources.some(source => source.replace(/\/$/, '') === read('cta_url').replace(/\/$/, ''))) sources.push(read('cta_url'));
    await settleLogo(values, website, gaps);
    const home = pageAt(website);
    const evidenceProblem = conceptProblem(values, { home, person: pageAt(read('person_source')), contact: pageAt(read('contact_source') || website) }, true);
    if (evidenceProblem) throw new Error(evidenceProblem);
    // The post writer gets the homepage too, so a prospect with no dated news still gets a specific opening.
    values.homepage_text = home.whole.replace(/\s+/g, ' ').slice(0, 1200);
    const opened = pages.map(page => `Opened primary source: ${page.url}\n${page.text.slice(0, 6500)}`).join('\n\n');
    const feedNote = await settleFeed(values, sources, gaps, needsBlog, {
        isOfficial, homeLinks: home.links, official, website, host,
    });
    // The essentials hold, so Nucleas now makes the layout, CTA block and post itself, before the finished concept is checked.
    if (compose) await compose(values);
    delete values.homepage_text;
    const problem = conceptProblem(values, { home, person: pageAt(read('person_source')), contact: pageAt(read('contact_source') || website) });
    if (problem) throw new Error(problem);
    return feedNote ? `${opened}\n\n${feedNote}` : opened;
}

/** Image addresses on a homepage that read as its logo, best first: logo images, then the site's own large icons. */
export function logoCandidates(html: string, pageUrl: string, company: string): string[] {
    const found: string[] = [];
    const absolute = (raw: string) => { try { return new URL(raw.replace(/&amp;/g, '&'), pageUrl).href; } catch { return null; } };
    for (const match of html.matchAll(/<img\b[^>]*>/gi)) {
        const tag = match[0];
        const src = /\ssrc=["']([^"']+)["']/i.exec(tag)?.[1];
        const url = src && absolute(src);
        if (!url || !/^https:/.test(url)) continue;
        if (looksLikeLogo(url, company) || /\b(?:alt|class|id)=["'][^"']*logo/i.test(tag)) found.push(url);
    }
    for (const match of html.matchAll(/<link\b[^>]*rel=["'][^"']*(?:apple-touch-icon|icon)[^"']*["'][^>]*>/gi)) {
        const href = /\shref=["']([^"']+)["']/i.exec(match[0])?.[1];
        const url = href && absolute(href);
        if (url && /^https:/.test(url) && !/\.ico(?:$|\?)/i.test(url)) found.push(url);
    }
    return [...new Set(found)];
}

/** The logo Nucleas can find by itself on a company's homepage, or null. */
export async function homepageLogo(website: string, company: string): Promise<string | null> {
    try { return logoCandidates((await browserFetch(website)).body, website, company)[0] ?? null; } catch { return null; }
}

/** Research's logo when it reads as one; otherwise one found on the homepage. Without any, there is nothing to render. */
async function settleLogo(values: Record<string, unknown>, website: string, gaps: string[]) {
    const company = String(values.company ?? '');
    const given = String(values.logo ?? '').trim();
    if (given && looksLikeLogo(given, company)) return;
    const found = await homepageLogo(website, company);
    if (!found) throw new Error(given ? `${given} does not look like the company's logo, and none was found on its homepage. Use its actual logo image.` : 'No logo was found on the company’s homepage. Cite its logo image.');
    values.logo = found;
    // Colors read from the wrong image are read again from the right one.
    if (values.colors_source) for (const key of ['primary_color', 'secondary_color', 'colors_source']) delete values[key];
    await fillBrandColors(values);
    gaps.push(`Logo: taken from the homepage (${found}); check it in the picture.`);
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
