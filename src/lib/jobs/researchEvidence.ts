import { Schema, model, models, type Model, type InferSchemaType, type Types } from 'mongoose';
import { z } from 'zod';
import { extractJson } from '@/lib/ai/json';
import { isSafePublicHttpsUrl } from '@/lib/ai/tools/ssrf';
import { browserNavigate } from '@/lib/ai/tools/browserClient';
import { webFetch } from '@/lib/ai/tools/webFetch';
import { JobRun } from '@/lib/models/Job';
import { isBrowserWorkerConfigured } from '@/lib/ai/tools/browserWorker';

/** Marks a fact code has seen on the page itself. */
export const CHECKED_METHOD = 'Opened and confirmed by Nucleas';

const schema = new Schema({
  organizationId: { type: Schema.Types.ObjectId, required: true },
  companyId: { type: Schema.Types.ObjectId, required: true },
  skill: { type: String, required: true },
  domain: { type: String, required: true },
  name: String, website: String, source: String,
  checkedAt: Date, pageStatus: String, observedLinks: [String],
  qualificationGap: String, lastTried: Date,
  /** Runs in a row that tried this lead and confirmed nothing new, so a dead end is not paid for over and over. */
  staleRuns: Number, lastRun: String,
  /** Checked facts: what was found, where, when and how. A model's claim is not a fact until code has seen it. */
  facts: [new Schema({ field: String, value: String, source: String, method: String, checkedAt: Date }, { _id: false })],
  /** Set only when a check proved this lead cannot qualify, unlike a page we could not open or have not checked. */
  ineligibleReason: String, ineligibleAt: Date,
}, { timestamps: true });
schema.index({ organizationId: 1, companyId: 1, skill: 1, domain: 1 }, { unique: true });
type Entry = InferSchemaType<typeof schema>;
export const ResearchEvidence: Model<Entry> = models.ResearchEvidence ?? model('ResearchEvidence', schema);
export type Scope = { organizationId: Types.ObjectId; companyId: Types.ObjectId; skill: string };
const url = z.string().max(1500).refine(isSafePublicHttpsUrl);
const lead = z.object({ name: z.string().trim().min(1).max(180), website: url, source: url });
const host = (value: string) => new URL(value).hostname.toLowerCase().replace(/^www\./, '');

/** Recover discovery hints, never validated signatures, from a worker's misplaced shortlist. */
export function spotlightShortlist(records: { values: Record<string, unknown>; sources: string[] }[], excluded: Set<string>) {
  if (records.length < 2) return [];
  const candidates = new Map<string, { name: string; website: string; checked: string[]; gap: string; score: number }>();
  for (const { values, sources } of records) {
    const name = String(values.company ?? '').trim();
    const checked = sources.filter(s => isSafePublicHttpsUrl(s));
    const social = checked.find(s => /^https:\/\/bsky\.app\/profile\/[\w.-]+\/?$/i.test(s));
    if (!name || !social) continue;
    const team = [values.team_source, values.person_source].find((s): s is string => typeof s === 'string' && checked.includes(s));
    const site = url.safeParse(values.website);
    // Infer a missing origin only from a cited team page corroborated by a second company page.
    const origin = site.success ? site.data : team && checked.some(s => s !== team && host(s) === host(team)) ? team : null;
    if (!origin) continue;
    const domain = host(origin);
    const own = checked.filter(s => host(s) === domain);
    if (!own.length || !allowed(domain, excluded) || /(^|\.)(bsky\.app|linkedin\.com|facebook\.com|instagram\.com|x\.com)$/.test(domain)) continue;
    const score = Number(Boolean(team && own.includes(team))) * 2 + Number(Boolean(values.email)) + Number(Boolean(values.feed)) + Number(Boolean(values.growth_date && values.growth_source));
    const gap = `Screening only. Verify the site links to ${social}, check team size and find a dated launch, hiring, expansion or funding announcement. Recheck: ${own.slice(0, 3).join(' ')}`;
    if ((candidates.get(domain)?.score ?? -1) < score) candidates.set(domain, { name, website: new URL(origin).origin + '/', checked: own, gap, score });
  }
  return [...candidates.values()].sort((a, b) => b.score - a.score).slice(0, 3);
}

export function researchExclusions(inventory: string, owned: string[]) {
  const excluded = new Set(owned.map(domain => domain.toLowerCase().replace(/^www\./, '')));
  type Site = { website_url?: string; login_url?: string };
  const data = extractJson(inventory) as { fullCatalog?: Site[]; existingCatalog?: Site[]; candidateQueue?: { domain: string }[]; dontAddList?: { domain: string }[]; previousCandidates?: { domain: string }[] } | null;
  for (const row of [...(data?.fullCatalog ?? []), ...(data?.existingCatalog ?? [])]) {
    for (const address of [row.website_url, row.login_url]) if (address && isSafePublicHttpsUrl(address)) excluded.add(host(address));
  }
  for (const row of [...(data?.candidateQueue ?? []), ...(data?.dontAddList ?? []), ...(data?.previousCandidates ?? [])]) excluded.add(row.domain);
  return excluded;
}

function allowed(domain: string, exclusions: Set<string>) {
  return ![...exclusions].some(value => domain === value || domain.endsWith('.' + value));
}

const FACT_LINKS: { field: string; pattern: RegExp; ownSite?: boolean }[] = [
  { field: 'bluesky', pattern: /^https:\/\/bsky\.app\/profile\/[\w.-]+\/?$/i },
  { field: 'feed', pattern: /^(?!.*\/(?:features?|docs?|help|guides?|blog\/[^/]+-)\/?)(?:.*\/(?:feed|rss|atom)(?:\.xml)?\/?(?:[?#].*)?$|.*\.(?:rss|atom)(?:[?#].*)?$)/i },
  { field: 'contact', pattern: /\/contact(?:-us)?\/?(?:[?#].*)?$/i, ownSite: true },
  { field: 'about', pattern: /\/(?:about(?:-us)?|team)\/?(?:[?#].*)?$/i, ownSite: true },
  { field: 'affiliate', pattern: /affiliate|partners?(?:hip)?(?:\/|$)/i, ownSite: true },
];

/** What a company's own homepage links to, as checked facts. */
export function homepageFacts(website: string, links: string[], now = new Date(), method = 'Link found on the official homepage') {
  const own = host(website);
  const onOwnSite = (link: string) => { try { return host(link) === own; } catch { return false; } };
  return FACT_LINKS.flatMap(({ field, pattern, ownSite }) => {
    const value = links.find(link => pattern.test(link) && (!ownSite || onOwnSite(link)));
    return value ? [{ field, value, source: website, method, checkedAt: now }] : [];
  });
}

/** Leads with more checked facts and a readable site come first, so paid judgment goes to the most promising. */
export function leadRank(lead: { facts?: unknown[] | null; pageStatus?: string | null; qualificationGap?: string | null }) {
  return (lead.facts?.length ?? 0) * 2 + (lead.pageStatus === 'opened' ? 1 : 0) - (lead.qualificationGap ? 1 : 0);
}

/** Leads with a recorded gap that one more check might settle. */
export function leadsNeedingCheck(scope: Scope) {
  return ResearchEvidence.countDocuments({ ...scope, qualificationGap: { $type: 'string' }, ineligibleAt: null });
}

const MAX_STALE_RUNS = 3;

/** Counts a run that worked on a lead. verifyLeadClaims resets the count whenever it confirms something new. */
export function countRun(filter: Record<string, unknown>, runId: string) {
  return ResearchEvidence.updateOne({ ...filter, lastRun: { $ne: runId } }, { $inc: { staleRuns: 1 }, $set: { lastRun: runId } });
}

/** The saved leads worth finishing: those already holding the link the job cannot work without. */
export function leadsToFinish<Lead extends { facts?: { field?: string | null }[] | null }>(scope: Pick<Scope, 'skill'>, reserve: Lead[]): Lead[] {
  const required = REQUIRED_HOMEPAGE_LINK[scope.skill];
  return reserve.filter(row => !required || row.facts?.some(fact => fact.field === required.field));
}

const WORTH_WRITING_ABOUT = ['team', 'growth', 'person'];

/**
 * A lead with enough confirmed for a spotlight: the Bluesky profile its own site links to, a logo to render, and at least
 * one checked fact about the people or their news. A lead that failed a run is not ready again until something new is confirmed.
 */
export function spotlightReady(lead: { facts?: { field?: string | null; method?: string | null; checkedAt?: Date | null }[] | null; qualificationGap?: string | null; lastTried?: Date | null }): boolean {
  const facts = lead.facts ?? [];
  const confirmed = facts.filter(fact => fact.method === CHECKED_METHOD && WORTH_WRITING_ABOUT.includes(fact.field ?? ''));
  if (!confirmed.length || !facts.some(fact => fact.field === 'bluesky') || !facts.some(fact => fact.field === 'logo' && fact.method === CHECKED_METHOD)) return false;
  return !lead.qualificationGap || !lead.lastTried || confirmed.some(fact => fact.checkedAt && fact.checkedAt > lead.lastTried!);
}

/** What a worker needs to pick up a saved lead, short enough that every lead fits. */
export function leadBrief(lead: { name?: string | null; website?: string | null; qualificationGap?: string | null; facts?: { field?: string | null; value?: string | null; source?: string | null }[] | null }) {
  return { name: lead.name, website: lead.website, verified: (lead.facts ?? []).map(fact => ({ fact: fact.field, value: fact.value, page: fact.source })), lastProblem: lead.qualificationGap ?? undefined };
}

export async function researchReserve(scope: Scope, excluded: Set<string>) {
  if (scope.skill === 'signature_outreach') {
    const used = await JobRun.distinct('output.records.values.prospect_domain', {
      organizationId: scope.organizationId, companyId: scope.companyId, 'output.records.values.screenshot': { $exists: true },
    });
    for (const domain of used) if (typeof domain === 'string') excluded.add(domain);
  }
  // A company can change in a month, so a finding of ineligible does not last forever.
  return ResearchEvidence.find({ ...scope, domain: { $nin: [...excluded] }, $and: [{ $or: [
      { checkedAt: { $gte: new Date(Date.now() - 30 * 86400000) } },
      { lastTried: { $gte: new Date(Date.now() - 30 * 86400000) } },
      { checkedAt: null, createdAt: { $gte: new Date(Date.now() - 30 * 86400000) } },
    ] }, { $or: [{ ineligibleAt: null }, { ineligibleAt: { $lt: new Date(Date.now() - 30 * 86400000) } }] }],
    // A later run, even the same day, picks up saved work. Only a lead that stops making progress rests, for a month.
    $or: [{ staleRuns: null }, { staleRuns: { $lt: MAX_STALE_RUNS } }, { lastTried: { $lt: new Date(Date.now() - 30 * 86400000) } }],
  }).sort({ pageStatus: -1, lastTried: 1, checkedAt: -1 }).limit(30).select('pageStatus name domain website source checkedAt observedLinks qualificationGap lastTried facts -_id').lean()
    .then(rows => rows.filter(row => allowed(row.domain, excluded)).sort((a, b) => leadRank(b) - leadRank(a)).slice(0, 5));
}

export const datasetAssignment = 'Return only JSON {"candidates":[{"name":"company name","website":"exact public company website","source":"exact discovery page URL"}]}. Supply up to ten distinct candidates, fewer if necessary. Omit unknown websites. A listing URL is not a candidate website.';

const MIN_LINKS_FOR_PROOF = 3;

export type OpenedLead = { thin: boolean; links: string[]; rendered: boolean; url?: string };

/** Opens a lead in the real browser, which sees links drawn by JavaScript. Without it, a plain fetch still gives partial evidence. */
export async function openLead(url: string): Promise<OpenedLead> {
  if (isBrowserWorkerConfigured()) {
    // Accuracy matters more than speed here: a slow site gets the browser's full time and a second try.
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        const page = await browserNavigate(url);
        const thin=page.text.trim().length<200;
        const challenge=/captcha|verify (?:you are|you're) human|access denied|security check/i.test(page.text.slice(0,500));
        if(challenge)return {thin:true,links:[],rendered:false,url:page.url};
        // A partial hydration or cookie overlay can hide ordinary homepage links.
        // Read once from the same public document before rejecting the prospect.
        if(thin || page.links.length<MIN_LINKS_FOR_PROOF){
          const html=await webFetch(page.url).catch(()=>null);
          if(html && html.url===page.url && !html.thin && (thin || html.links.length>page.links.length)){
            return {thin:false,links:[...new Set([...html.links,...page.links])],rendered:false,url:page.url};
          }
        }
        return {thin, links:page.links, rendered:true, url:page.url};
      } catch (error) {
        console.warn(`[research] browser attempt ${attempt} could not open ${url}`, error instanceof Error ? error.message : 'unknown');
      }
    }
  }
  const page = await webFetch(url);
  return { thin: page.thin, links: page.links, rendered: false, url: page.url };
}

/** A homepage link a job cannot work without, so a real browser not finding it settles the question. */
const REQUIRED_HOMEPAGE_LINK: Record<string, { field: string; reason: string }> = {
  signature_outreach: { field: 'bluesky', reason: 'No Bluesky profile is linked from the official homepage.' },
};

/** Two hosts on the same site, so a listing and its own redirect links count as one. */
function sameSite(a: string, b: string) {
  const root = (value: string) => {
    const parts = value.split('.');
    const countryCode = parts.length > 2 && parts[parts.length - 1].length === 2 && parts[parts.length - 2].length <= 3;
    return parts.slice(countryCode ? -3 : -2).join('.');
  };
  return root(a) === root(b);
}

/**
 * Opens a lead and saves what its page shows. A redirect counts as the company it lands on. Returns null when the lead
 * turns out to be excluded, or to be the listing that named it rather than a company of its own.
 */
async function checkLead(scope: Scope, candidate: z.infer<typeof lead>, excluded: Set<string>, open: (url: string) => Promise<OpenedLead>, listing?: string) {
  const named = { ...scope, domain: host(candidate.website) };
  if (await ResearchEvidence.exists({ ...named, pageStatus: 'opened', checkedAt: { $gt: new Date(Date.now() - 86400000) } })) return { domain: named.domain, inserted: 0, status: null, receipt: null };
  let website = candidate.website;
  let page = await open(website).catch(() => null);
  if (page?.url && isSafePublicHttpsUrl(page.url) && host(page.url) !== host(website)) {
    website = new URL(page.url).origin + '/';
    page = await open(website).catch(() => null);
  }
  const domain = host(website);
  // A company often cites its own homepage as the source. Only a deeper page or another host on the listing's site is the listing itself.
  const isListing = Boolean(listing && sameSite(domain, host(listing)) && (new URL(website).pathname !== '/' || domain !== host(listing)));
  if (!allowed(domain, excluded) || isListing) return null;
  const filter = { ...scope, domain };
  const result = await ResearchEvidence.updateOne(filter, { $setOnInsert: { ...filter, name: candidate.name, website, source: candidate.source } }, { upsert: true });
  const pageStatus = !page ? 'inaccessible' : page.thin ? 'limited' : 'opened';
  const links = (page?.links ?? []).filter(link => /feed|rss|atom|about|team|contact|bsky|affiliate|partner/i.test(link)).slice(0, 10);
  // Only what the page itself showed replaces earlier facts. A page that failed to open says nothing about them.
  const facts = page ? homepageFacts(website, page.links ?? [], new Date(), page.rendered ? 'Link found on the official homepage in a real browser' : 'Link found in the official homepage HTML') : [];
  const required = REQUIRED_HOMEPAGE_LINK[scope.skill];
  const hasRequired = Boolean(required && facts.some(fact => fact.field === required.field));
  // A challenge or error page can have text but hardly any links, and says nothing about the real site.
  const proven = Boolean(required && page?.rendered && pageStatus === 'opened' && !hasRequired && page.links.length >= MIN_LINKS_FOR_PROOF);
  // Refresh homepage observations without erasing facts confirmed by a deeper page check.
  const verified = { $filter: { input: { $ifNull: ['$facts', []] }, as: 'fact',
    cond: { $eq: ['$$fact.method', CHECKED_METHOD] } } };
  await ResearchEvidence.updateOne(filter, [
    { $set: { pageStatus, checkedAt: new Date(), website: { $literal: website }, source: { $literal: candidate.source },
      ...(page ? { observedLinks: { $literal: links }, facts: { $let: { vars: { kept: verified }, in: { $concatArrays: [
        '$$kept', { $filter: { input: { $literal: facts }, as: 'observed',
          cond: { $not: [{ $in: ['$$observed.field', '$$kept.field'] }] } } },
      ] } } } } : {}),
      ...(proven ? { ineligibleReason: required!.reason, ineligibleAt: new Date() } : {}) } },
    ...(hasRequired ? [{ $unset: ['ineligibleReason', 'ineligibleAt'] }] : []),
  ]);
  return { domain, inserted: result.upsertedCount, status: pageStatus, receipt: JSON.stringify({ domain, checked: website, pageStatus, links, facts: facts.map(fact => fact.field) }) };
}

export async function saveScoutBatch(scope: Scope, report: string, excluded: Set<string>, open: (url: string) => Promise<OpenedLead> = openLead) {
  const raw = extractJson(report) as { candidates?: unknown[] } | null;
  const batch = new Map<string, z.infer<typeof lead>>();
  for (const item of Array.isArray(raw?.candidates) ? raw.candidates.slice(0, 20) : []) {
    const parsed = lead.safeParse(item);
    if (!parsed.success) continue;
    const domain = host(parsed.data.website);
    if (allowed(domain, excluded)) batch.set(domain, parsed.data);
    if (batch.size === 10) break;
  }
  let discovered = 0;
  let opened = 0;
  const receipts: string[] = [];
  for (const candidate of batch.values()) {
    const checked = await checkLead(scope, candidate, excluded, open, candidate.source);
    if (!checked) continue;
    discovered += checked.inserted;
    if (checked.status === 'opened') opened++;
    if (checked.receipt) receipts.push(checked.receipt);
  }
  return { discovered, opened, receipts };
}

/** Whether a model call really opened pages, so what it says it screened can be taken as its own work. */
export function openedPages(tools: readonly string[] | undefined) {
  return (tools ?? []).some(tool => ['web_fetch', 'browser_navigate', 'site_map'].includes(tool));
}

/**
 * Saves every company a worker says it looked at, even when the run returns nothing, so the work is not paid for twice.
 * The browser opens each one itself. The worker's reason is kept as a note, and it can never rule a company out.
 */
export async function saveScreened(scope: Scope, screened: { name: string; website: string; checked: string[]; gap: string }[], excluded: Set<string>, runId: string, open: (url: string) => Promise<OpenedLead> = openLead) {
  let discovered = 0;
  let opened = 0;
  const names: string[] = [];
  const receipts: string[] = [];
  for (const item of screened.slice(0, 10)) {
    const parsed = lead.safeParse({ name: item.name, website: item.website, source: item.checked.find(isSafePublicHttpsUrl) ?? item.website });
    if (!parsed.success || !allowed(host(parsed.data.website), excluded)) continue;
    const checked = await checkLead(scope, parsed.data, excluded, open);
    if (!checked) continue;
    discovered += checked.inserted;
    if (checked.status === 'opened') opened++;
    if (checked.receipt) receipts.push(checked.receipt);
    names.push(parsed.data.name);
    await ResearchEvidence.updateOne({ ...scope, domain: checked.domain }, { $set: { lastTried: new Date(), ...(item.gap ? { qualificationGap: item.gap.slice(0, 700) } : {}) } });
    await countRun({ ...scope, domain: checked.domain }, runId);
  }
  return { discovered, opened, names, receipts };
}

export async function rememberQualificationGap(scope: Scope, values: Record<string, unknown>, sources: string[], gap: string, excluded: Set<string>, runId: string, ineligible = false) {
  const parsed = lead.safeParse({ name: values.company ?? values.name, website: values.website ?? values.website_url, source: sources[0] });
  if (!parsed.success || !allowed(host(parsed.data.website), excluded)) return;
  const filter = { ...scope, domain: host(parsed.data.website) };
  await ResearchEvidence.updateOne(filter, { $setOnInsert: { ...filter, ...parsed.data },
    $set: { qualificationGap: gap.slice(0, 700), lastTried: new Date(), ...(ineligible ? { ineligibleReason: gap.slice(0, 700), ineligibleAt: new Date() } : {}) } }, { upsert: true });
  await countRun(filter, runId);
}
