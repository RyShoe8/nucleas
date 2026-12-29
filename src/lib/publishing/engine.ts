import { createHash } from 'node:crypto';
import { reliabilityEnabled } from '@/lib/jobs/reliabilityFlags';
import { withoutItemCap } from '@/lib/ai/control/itemCap';
import { companyTeamContext } from '@/lib/companies/teamContext';
import { readEventRoundup } from './eventRoundup';
import { dealForKey, emailOffers, hasSeveralOffers, isBestOffer, sourceItemId, type EmailOffers } from './dealOffers';
import { applyAdminFieldRules, fillWithoutCallingFree, paidOfferCalledFree, withDealAmounts, withDefaultEndDate, withTitleSlug, titleSlug, type DealAmounts } from './adminRules';
import { retryDatabaseRead } from '@/lib/db/retryRead';
import { recipientOnlyItem } from '@/lib/watches/offerEligibility';
import { redditDealBlock, redditDealHistory, withRedditDealLock } from './redditDeals';
import { dealStrengthPct, gameplayRewardNotPurchase } from '@/lib/watches/dealMetrics';
import 'server-only';
import { Types } from 'mongoose';
import { Job, JobRun, type JobRunProgressStage } from '@/lib/models/Job';
import { PublishDelivery, PublishItem } from '@/lib/models/Publishing';
import { brandVoiceContext } from '@/lib/brandVoice/service';
import { editorialExample } from '@/lib/brandVoice/editorialExamples';
import { ContentWatch, WatchItem } from '@/lib/models/Watch';
import { upstreamContext } from '@/lib/companies/upstreamContext';
import { valueLines as watchValueLines, watchSettings } from '@/lib/watches/settings';
import { IntegrationConnection } from '@/lib/models/Integration';
import { readConnectionCredential } from '@/lib/integrations/connections';
import { getCompanyProfile, loadCompanyViewer, type CompanyViewer } from '@/lib/companies/companyProfile';
import { askEngine } from '@/lib/ai/engine/ask';
import type { Need } from '@/lib/ai/engine/select';
import { researchSearch } from '@/lib/ai/tools/webSearch';
import { checkPages } from '@/lib/ai/research/pageChecks';
import { POST_METHOD, postMethod } from '@/lib/ai/research/standard';
import { applyReviewEdits, gatherPostFacts, postReviewPrompt, readPostReview, type OpenFn, type ResearchedFact, type SearchFn } from './postResearch';
import type { CostLevel } from '@/lib/ai/engine/select';
import { buildDealKey, formatDealLine } from '@/lib/watches/dealFormat';
import { adminSessionFor } from '@/lib/companies/adminAccount';
import type { DealMetrics } from '@/lib/watches/types';
import { heartbeatJobRun } from '@/lib/jobs/runLifecycle';
import type { JobRunOutput } from '@/lib/jobs/schema';
import { jobScheduleSchema } from '@/lib/jobs/schema';
import { nextScheduledAt } from '@/lib/jobs/schedule';
import { MANUAL_ONLY, PLATFORM_LABEL, SOCIAL_PLATFORMS, cadenceLabel, publishingConfigSchema, type AdminTarget, type PublishChannel, type PublishPlatform, type PublishingConfig } from './config';
import { addRecord, fillValues, valueLines, type AdminBrowser, type AdminSession } from './admin';
import { workerAdminBrowser } from './adminBrowser';
import { PLATFORM_RULES, charCount, composePost, describeResearchedFacts, draftLength, fallbackSocialDraft, followEditsPrompt, parseDraft, relabelNewItemTitle, type Draft, type Writer } from './compose';
import { readPageFacts, type PageFacts } from './pageFacts';
import { listSitePages } from './siteSource';
import { PublishError, publishToBluesky, publishToFacebook, type PostInput } from './publishers';

/**
 * Runs publishing jobs. Each hourly run reads the job's source, keeps a record of every item it has
 * seen, writes one post per channel for each new item in the company's approved Voice, then posts it
 * (auto) or prepares a ready-to-post card (manual). Attention reads these cards for the reviewer and
 * the job's notify list; each person's summary settings control email delivery.
 *
 * Safeguards: nothing that existed when the job was switched on is ever posted (the baseline); a burst
 * of "new" items (a site restructure) is recorded, not posted; an automatic post that fails becomes a
 * manual card instead of vanishing; and a post is marked as being published before the platform is
 * called, so a crash or retry can never post it twice.
 */

/** More new items than this in one check is treated as a site change, not a release. */
export const MAX_NEW_PER_RUN = 5;

import { siteRequest, secretFor, siteSchema } from '@/lib/roundups/sources';
import { queueLaunchPromo, launchProjectId } from '@/lib/video/launchPromo';
import { launchEndpoint, refreshLaunchGuidance } from './gameLaunch';
import { readLaunchPage, type LaunchDetails } from './launchPage';
import { finishLaunch, launchEvidence, launchLengthIssue } from './compose';
import type { FetchLike } from '@/lib/utils/fetchLike';

export interface PublishDeps {
  publishedGames?: typeof siteRequest;
  fetcher?: FetchLike;
  write?: Writer;
  /** Independent review through the shared review route. */
  review?: Writer;
  publish?: Partial<Record<PublishPlatform, (credential: string, input: PostInput) => Promise<{ url: string }>>>;
  /** The browser that opens the company's admin (the VPS worker by default). */
  admin?: AdminBrowser;
  /** The admin session to use instead of the saved one (tests). */
  adminSession?: AdminSession | null;
  search?: SearchFn;
  openPages?: OpenFn;
}

/** The same deal sent in several emails within this window is added once. */
const DEDUPE_DAYS = 14;

const DEFAULT_PUBLISHERS: Record<string, (credential: string, input: PostInput, fetcher?: FetchLike) => Promise<{ url: string }>> = {
  bluesky: publishToBluesky,
  facebook: publishToFacebook,
};

interface SourceEntry {
  key: string;
  url: string | null;
  title: string;
  date: Date | null;
  /** Emails: who sent it and which offer it is, so a repeat of the same deal is recognized. */
  dedupe?: string | null;
  publishedGame?: { description: string; text: string };
  roundup?: { description: string; text: string; requiredLinks?: string[] };
}

interface ItemFacts {
  launch?: LaunchDetails;
  requiredLinks?: string[];
  editorialText?: string;
  dealValuePct?: number;
  /** The amounts of the deal dealValuePct was worked out from. */
  dealAmounts?: DealAmounts;
  /** Not the email's best package: it goes on the site but is never shared. */
  lesserOffer?: boolean;
  title: string;
  description: string;
  text: string;
  image: string | null;
  images: string[];
  video: string | null;
  extra: string[];
  link: string | null;
}

function requiresCasinoOffer(config: PublishingConfig | null): boolean {
  return config?.source.type === 'mailbox' && Boolean(config.admin?.fields.some(field =>
    field.required && /\bcasino\b/i.test(`${field.key.replaceAll('_', ' ')} ${field.label}`)
  ));
}

function publicDealProblem(item: { bestDeal?: DealMetrics | null; subject?: string | null; text?: string | null; summary?: string | null; keyPoints?: { text?: string | null }[] | null }, casinoOnly: boolean): string | null {
  if (casinoOnly) {
    const offerText = [item.subject, item.text].filter(Boolean).join(' ');
    const gamingUnit = /^(?:SC|GC|sweeps? coins?|sweepstakes coins?|gold coins?)$/i.test(item.bestDeal?.credit_unit?.trim() ?? '');
    const gamingOffer = /\b(?:sweeps? coins?|sweepstakes coins?|gold coin packs?|free spins?|deposit bonus(?:es)?|casino credits?|bonus bets?|free bets?|playthrough|wagering requirements?)\b|\b\d+(?:\.\d+)?\s*(?:SC|GC)\b/i.test(offerText);
    if (!gamingOffer && !(gamingUnit && item.bestDeal?.mode === 'pay_vs_credited_value')) return 'The email has no evidence of a casino offer. It is excluded from this casino deal feed.';
  }
  if (!item.bestDeal) return null;
  if (recipientOnlyItem(item)) return 'This offer is restricted to its email recipient or account and cannot be shared publicly.';
  if (gameplayRewardNotPurchase(item.bestDeal, [item.subject, item.text, item.summary, ...(item.keyPoints ?? []).map(point => point.text)].filter(Boolean).join('\n'))) return 'This is a gameplay reward, challenge or prize draw, not a guaranteed purchase deal. It cannot be published with purchase/bonus amounts.';
  return null;
}

type JobLike = { teamRole?: string | null; request?: string; design?: unknown; _id: Types.ObjectId; organizationId: Types.ObjectId; companyId: Types.ObjectId; createdByUserId: Types.ObjectId; level?: CostLevel | null; publishing?: unknown };

export function readConfig(job: { publishing?: unknown }): PublishingConfig | null {
  const parsed = publishingConfigSchema.safeParse(job.publishing);
  if (!parsed.success) return null;
  // Jobs set up before "news" was recognised stored the section's name wrongly singularised ("new"): use the right word.
  const source = parsed.data.source;
  if (source.type === 'site' && source.publishedGames) return { ...parsed.data, brief: refreshLaunchGuidance(parsed.data.brief) };
  if (source.type === 'site' && source.noun === 'new' && /^\/news\/?$/i.test(source.pathPrefix)) return { ...parsed.data, source: { ...source, noun: 'article' } };
  if (source.type === 'mailbox' && parsed.data.channels.some((channel) => channel.platform === 'reddit') && parsed.data.minimumSocialValuePct !== undefined && !parsed.data.redditDealPolicy) return { ...parsed.data, redditDealPolicy: { timezone: parsed.data.adminTimezone ?? 'UTC' } };
  return parsed.data;
}

// ---------- Sources ----------

async function listEntries(job: JobLike, config: PublishingConfig, deps: PublishDeps): Promise<SourceEntry[]> {
  if(config.source.type==='video')return [];
  if (config.source.type === 'site') {
    if (config.source.publishedGames) {
      const checkpoint = job.publishing as { baselineAt?: Date; launchCursor?: Date };
      const since = checkpoint.launchCursor ?? checkpoint.baselineAt ?? new Date(Date.now() - 90 * 86400000);
      const url = new URL(launchEndpoint);
      url.searchParams.set('since', new Date(since).toISOString());
      const end = new Date(Math.min(Date.now(), new Date(since).getTime() + 90 * 86400000));
      url.searchParams.set('until', end.toISOString());
      const secret = secretFor(String(job.companyId), launchEndpoint);
      if (!secret) throw new Error('Connect the PlayBound publication integration first.');
      const data = siteSchema.parse(await (deps.publishedGames ?? siteRequest)(url.href, secret, 'GET'));
      return data.games.reverse().map(game => {
        const page = new URL(game.url);
        if (!['playbound.club','www.playbound.club'].includes(page.hostname) || page.protocol !== 'https:' || page.pathname !== '/games/' + game.slug || page.username || page.password || page.port) throw new Error('Invalid published game URL.');
        return { key: game.id, url: page.href, title: game.title, date: new Date(game.publishedAt), publishedGame: {
          description: game.description ?? game.tagline ?? '', text: [game.longDescription, game.tagline, ...(game.features ?? []), ...(game.genres ?? [])].filter(Boolean).join('\n'),
        } };
      });
    }
    if (config.source.roundup) {
      const roundup = await readEventRoundup(config.source, deps.fetcher);
      return roundup ? [{ ...roundup, roundup }] : [];
    }
    const pages = await listSitePages(config.source, deps.fetcher);
    return pages.map((p) => ({ key: p.url, url: p.url, title: p.title ?? '', date: p.date }));
  }
  const rows = await WatchItem.find({ organizationId: job.organizationId, watchId: new Types.ObjectId(config.source.watchId), flagged: true })
    .sort({ sentAt: -1 })
    .limit(100)
    .select('_id subject sentAt link fromEmail bestDeal offers text summary keyPoints')
    .lean<{ _id: Types.ObjectId; subject?: string; sentAt?: Date; link?: string; fromEmail?: string; bestDeal?: DealMetrics; offers?: DealMetrics[]; text?: string; summary?: string; keyPoints?: { text?: string }[] }[]>();
  const watch = rows.some(hasSeveralOffers) ? await ContentWatch.findOne({ _id: new Types.ObjectId(config.source.watchId), organizationId: job.organizationId }).select('fields rank mode threshold minDiscountPct').lean() : null;
  const minPct = watch ? watchSettings(watch).minDiscountPct : 0;
  // Each package an email offers is its own deal, judged on its own value.
  let eligible = rows.flatMap(row => emailOffers(row, minPct)
    .filter(offer => !publicDealProblem({ ...row, bestDeal: offer.deal }, requiresCasinoOffer(config)))
    .map(offer => ({ row, ...offer })));
  // A job with no admin channel only posts to social, which carries only the best package.
  if (!config.channels.some((c) => c.platform === 'admin')) eligible = eligible.filter(({ key }) => isBestOffer(key));
  if (config.minimumSocialValuePct !== undefined && config.channels.some((c) => c.platform !== 'admin')) {
    eligible = eligible.filter(({ key, deal }) => !isBestOffer(key) || (deal && dealStrengthPct(deal) > config.minimumSocialValuePct! / 100 + Number.EPSILON));
  }
  if (config.socialLinkTemplate && !config.channels.some((channel) => channel.platform === 'admin')) {
    const deliveries = await PublishDelivery.find({ organizationId: job.organizationId, companyId: job.companyId, platform: 'admin', status: 'posted', 'values.slug': { $type: 'string', $ne: '' } }).select('itemId').lean();
    const items = await PublishItem.find({ _id: { $in: deliveries.map((delivery) => delivery.itemId) }, organizationId: job.organizationId, companyId: job.companyId, key: { $in: eligible.map(({ key }) => key) } }).select('key').lean();
    const publishedKeys = new Set(items.map((item) => item.key));
    eligible = eligible.filter(({ key }) => publishedKeys.has(key));
  }
  return eligible.map(({ row, key, deal }) => ({ key, url: row.link ?? null, title: `${row.subject ?? ''}${hasSeveralOffers(row) && deal ? ` · ${formatDealLine(deal)}` : ''}`, date: row.sentAt ?? null, dedupe: dedupeKeyFor(row.fromEmail, deal) }));
}

/** "goldenhearts.com|20-40-sc-pay_vs_credited_value": the sender's domain and the offer's amounts. */
export function dedupeKeyFor(fromEmail: string | undefined, deal: DealMetrics | null | undefined): string | null {
  const domain = fromEmail?.split('@')[1]?.toLowerCase().replace(/^(mail|email|news|info|promo|promotions|marketing)\./, '');
  return domain && deal ? `${domain}|${buildDealKey(deal)}`.slice(0, 300) : null;
}

async function factsFor(job: JobLike, config: PublishingConfig, entry: SourceEntry, deps: PublishDeps): Promise<ItemFacts> {
  if(config.source.type==='video')throw Error('Video publications use their approved studio result.');
  if (config.source.type === 'site') {
    if (entry.publishedGame) {
      const page = entry.url ? await readLaunchPage(entry.url, deps.fetcher).catch(() => null) : null;
      const launch: LaunchDetails = page?.launch ?? { additions: [], editions: [], incomplete: true };
      return { ...entry.publishedGame, title: entry.title, link: entry.url, launch, extra: launchEvidence(launch), image: config.image?.url ?? page?.image ?? null, images: [], video: null };
    }
    if (entry.roundup && config.source.roundup?.imageRequired && !config.image) throw new Error('Upload the required image before running this roundup.');
    if (entry.roundup) return { title: entry.title, ...entry.roundup, extra: [], link: entry.url, image: config.image?.url ?? null, images: [], video: null };
    const page: PageFacts = await readPageFacts(entry.url!, deps.fetcher);
    return { ...page, ...(config.image ? { image: config.image.url, images: [] } : {}), title: page.title || entry.title, extra: [], link: entry.url };
  }
  const [item, watch] = await Promise.all([
    WatchItem.findOne({ _id: new Types.ObjectId(sourceItemId(entry.key)), organizationId: job.organizationId })
      .select('subject text summary keyPoints bestDeal offers values link fromName sentAt')
      .lean<{ subject?: string; text?: string; summary?: string; keyPoints?: { text?: string }[]; bestDeal?: DealMetrics; offers?: DealMetrics[]; values?: Record<string, string>; link?: string; fromName?: string; sentAt?: Date }>(),
    ContentWatch.findOne({ _id: new Types.ObjectId(config.source.watchId), organizationId: job.organizationId }).select('fields rank mode threshold minDiscountPct').lean(),
  ]);
  const fields = watch ? watchSettings(watch).fields : [];
  const deal = item ? dealForKey(item, entry.key) : null;
  const dealProblem = item ? publicDealProblem({ ...item, bestDeal: deal }, requiresCasinoOffer(config)) : null;
  if (dealProblem) throw new Error(dealProblem);
  const several = Boolean(item && deal && hasSeveralOffers(item));
  let link = item?.link ?? entry.url;
  if (config.socialLinkTemplate && !config.channels.some((channel) => channel.platform === 'admin')) {
    const siblings = await PublishItem.find({ organizationId: job.organizationId, companyId: job.companyId, key: entry.key }).select('_id').lean();
    const admin = await PublishDelivery.findOne({ organizationId: job.organizationId, companyId: job.companyId, itemId: { $in: siblings.map((row) => row._id) }, platform: 'admin', status: 'posted', 'values.slug': { $type: 'string', $ne: '' } }).sort({ createdAt: -1 }).select('values').lean();
    // The original email link belongs in admin intake; social copy uses the site's public record.
    link = typeof admin?.values?.slug === 'string' ? config.socialLinkTemplate.replace('{slug}', encodeURIComponent(admin.values.slug)) : null;
  }
  return {
    ...(isBestOffer(entry.key) ? {} : { lesserOffer: true }),
    ...(deal ? { dealValuePct: dealStrengthPct(deal) * 100, dealAmounts: { pay: deal.you_pay, ...(deal.mode === 'retail_list_vs_sale' ? {} : { credit: deal.baseline_value }) } } : {}),
    title: several ? `${item?.subject ?? entry.title} · ${formatDealLine(deal!)}` : item?.subject ?? entry.title,
    description: item?.summary ?? '',
    text: '',
    image: null,
    images: [],
    video: null,
    extra: [
      item?.fromName ? `From: ${item.fromName}` : '',
      ...(config.adminTimezone ? [`Site timezone: ${config.adminTimezone}. Use this timezone for all admin dates and times.`, `Today at the site: ${new Intl.DateTimeFormat('en-CA', { timeZone: config.adminTimezone }).format(new Date())}`, ...(item?.sentAt ? [`Email sent at the site: ${new Intl.DateTimeFormat('en-US', { timeZone: config.adminTimezone, dateStyle: 'full', timeStyle: 'short' }).format(item.sentAt)}`] : [])] : []),
      `Today (UTC): ${new Date().toISOString().slice(0, 10)}`,
      ...(item?.sentAt ? [`Email sent (UTC): ${item.sentAt.toISOString()}`] : []),
      deal ? `Deal: ${formatDealLine(deal)}` : '',
      several ? `The email lists ${item!.offers!.length} packages and each is its own separate ${config.source.noun}. This one covers only the package in the Deal line, so never mention the others. Its title must say what is paid and what is received, so it can be told apart from them.` : '',
      ...watchValueLines(item?.values, fields),
      ...(item?.keyPoints ?? []).slice(0, 6).map((p) => `Key fact: ${p.text ?? ''}`),
    ].filter(Boolean),
    link,
  };
}

// ---------- Drafting ----------

/** The brand Voice alone, without the team member context that follows it. Filling in a form needs the wording, not the playbook. */
const TEAM_CONTEXT_START = '\n\n# Company team member:';
function voiceOnly(persona: string | null | undefined): string | null {
  if (!persona) return null;
  const cut = persona.indexOf(TEAM_CONTEXT_START);
  return (cut >= 0 ? persona.slice(0, cut) : persona).trim() || null;
}

async function approvedPersona(job: JobLike): Promise<string | null> {
  const [voice, team] = await Promise.all([brandVoiceContext(job.organizationId, job.companyId), companyTeamContext(job)]);
  return voice ? [voice, team].filter(Boolean).join('\n\n') : null;
}

/** failures: each model that gave no answer and why, so a card can say why it could not be filled. */
function engineWriter(job: JobLike, failures?: string[], interactive = false, choice: { need?: Need; level?: 'free'; timeoutMs?: number } = {}): Writer {
  return async ({ system, user, maxTokens }) =>
    (await askEngine({
      organizationId: String(job.organizationId), userId: String(job.createdByUserId), need: choice.need ?? 'write', level: choice.level ?? job.level ?? undefined, system, user, maxTokens, attemptTimeoutMs: choice.timeoutMs ?? 45_000, interactive,
      ...(choice.need === 'review' ? {
        maxAttempts: 3,
        validate: (text: string) => {
          if (readPostReview(text)) return null;
          console.error(`[publishing] job ${job._id} unreadable review (${text.length} characters): ${text.slice(0, 300)} … ${text.slice(300).slice(-200)}`);
          return 'The reviewer did not return a valid pass or fail verdict.';
        },
      } : {}),
      onFailure: (f) => {
        console.error(`[publishing] job ${job._id} model gave no answer: ${f.model}: ${f.reason}`);
        failures?.push(`${f.model}: ${f.reason}`.slice(0, 300));
      },
    }))?.text ?? null;
}

/** When no model can write, a plain post from the facts still lets a person post it (never auto-posted). */
function fallbackDraft(platform: PublishPlatform, facts: ItemFacts, noun: string): Draft {
  if (platform === 'reddit' || platform === 'facebook' || platform === 'bluesky') return fallbackSocialDraft(platform, facts, noun);
  return { title: null, body: facts.description || `A new ${noun} is here.` };
}

interface Prepared {
  draft: Draft;
  /** False when no model wrote it (or a required admin field could not be filled): never sent automatically. */
  written: boolean;
  /** Admin records: the form values. */
  values?: Record<string, string | boolean>;
  problem?: string;
  /** Facts from other sites the post was written with. */
  researched?: ResearchedFact[];
}

type DraftContext = { previousDraft?: Draft; companyName: string; persona: string | null; subreddit: string | null; strategy?: string; /** Why model calls gave no answer, for card messages. */ failures?: string[] };

async function prepareAdmin(target: AdminTarget, config: PublishingConfig, facts: ItemFacts, context: DraftContext, write: Writer, failures?: string[]): Promise<Prepared> {
  const before = failures?.length ?? 0;
  const withRules = (values: Record<string, string | boolean>) => withTitleSlug(target.fields, withDealAmounts(target.fields, applyAdminFieldRules(config, values, facts.dealValuePct, facts.link, !facts.lesserOffer), facts.dealAmounts));
  const filled = await fillWithoutCallingFree(
    (notes) => fillValues(target, { title: facts.title, description: facts.description, extra: [...facts.extra, ...notes], link: facts.link }, { companyName: context.companyName, noun: config.source.noun, brief: config.brief, persona: voiceOnly(context.persona), strategy: context.strategy }, write),
    (answer) => paidOfferCalledFree(target.fields, withRules(answer.values), facts.dealAmounts),
    facts.dealAmounts,
  );
  if (!filled) {
    const why = failures && failures.length > before ? ` (${failures.slice(before).join(' · ')})` : ' (the model’s answer could not be read)';
    return {
      draft: { title: null, body: [facts.title, facts.description, ...facts.extra.filter((line) => !/^(Site timezone|Today|Email sent)\b/.test(line))].filter(Boolean).join('\n').trim() },
      written: false,
      values: {},
      problem: `Nucleas could not fill in the form values${why}. Use “Fill it in again”, or Edit deal to enter them.`.slice(0, 1000),
    };
  }
  filled.values = withRules(filled.values);
  if (config.adminDefaultEndDays) filled.values = withDefaultEndDate(target.fields, filled.values, config.adminDefaultEndDays);
  filled.unfilled = target.fields.filter((f) => f.required && f.type !== 'file' && (filled.values[f.key] === undefined || filled.values[f.key] === '')).map((f) => f.label || f.key);
  const calledFree = paidOfferCalledFree(target.fields, filled.values, facts.dealAmounts);
  const lines = valueLines(target.fields, filled.values);
  return {
    draft: { title: facts.title.slice(0, 300) || null, body: lines.map((l) => `${l.label}: ${l.value}`).join('\n') || facts.title },
    written: filled.unfilled.length === 0 && calledFree.length === 0,
    values: filled.values,
    ...(filled.unfilled.length ? { problem: `The facts did not give these required fields, so it was not added automatically: ${filled.unfilled.join(', ')}.` } : calledFree.length ? { problem: `This offer has a price, but ${calledFree.join(' and ')} calls it free, so it was not added automatically. Use “Fill it in again”, or Edit deal to change the wording.` } : {}),
  };
}

/** Facts from other sites, gathered by code and free models. Only when a post will be written from them. */
async function researchFor(job: JobLike, config: PublishingConfig, facts: ItemFacts, deps: PublishDeps): Promise<ResearchedFact[]> {
  if (!postMethod(config.source).research || !config.channels.some((channel) => channel.platform !== 'admin')) return [];
  return gatherPostFacts({ title: facts.title, description: facts.description, link: facts.link, noun: config.source.noun }, {
    search: deps.search ?? (async (query) => (await researchSearch(query, { limit: 6, depth: 'standard', organizationId: String(job.organizationId) })).hits),
    open: deps.openPages ?? ((urls) => checkPages(urls)),
    // A small job the page itself can check, which is what the free model is for. Never paid, whatever the job's level.
    extract: deps.write ?? engineWriter(job, undefined, false, { need: 'utility', level: 'free', timeoutMs: 60_000 }),
  });
}

async function draftAll(job: JobLike, config: PublishingConfig, facts: ItemFacts, context: DraftContext, write: Writer, deps: PublishDeps = {}): Promise<Map<PublishPlatform, Prepared>> {
  const out = new Map<PublishPlatform, Prepared>();
  const method = postMethod(config.source);
  const strong = method.strongWriting ? deps.write ?? engineWriter(job, context.failures, false, { need: POST_METHOD.writerNeed, timeoutMs: POST_METHOD.writerTimeoutMs }) : null;
  const researched = await researchFor(job, config, facts, deps);
  for (const channel of config.channels) {
    if (channel.platform === 'admin') {
      if (config.admin) out.set('admin', await prepareAdmin(config.admin, config, facts, context, write, context.failures));
      continue;
    }
    const composeInput = {
        launch: facts.launch,
        previousDraft: context.previousDraft,
        platform: channel.platform,
        companyName: context.companyName,
        persona: context.persona ?? '',
        example: config.examples[channel.platform]?.text ?? '',
        brief: config.brief,
        roundup: config.source.type === 'site' && Boolean(config.source.roundup),
        noun: config.source.noun,
        facts: { title: facts.title, description: facts.description, text: facts.text, video: facts.video, extra: facts.extra, requiredLinks: facts.requiredLinks, researched },
        link: facts.link,
        subreddit: context.subreddit,
        strategy: context.strategy,
        roomToThink: Boolean(strong),
    };
    // The stronger writer first, and the usual one if it gives no answer, so a post is never lost to one model.
    let draft = strong ? await composePost(composeInput, strong).catch(() => null) : null;
    draft ??= await composePost({ ...composeInput, roomToThink: false }, write).catch(() => null);
    // Always review the exact draft handed to delivery, including rewritten links.
    const finalize=(draft:Draft)=>{
      if (facts.launch && facts.link) return finishLaunch(composeInput.platform, draft, facts.link, facts.launch);
      if (draft && !(config.source.type === 'site' && config.source.roundup) && config.socialLinkTemplate && facts.link && channel.platform === 'reddit') {
        draft.body = draft.body.replace(/https?:\/\/[^\s<>\)\]]+/g, facts.link);
        if (!draft.body.includes(facts.link)) draft.body = `${draft.body}\n\n${facts.link}`;
      }
      // A "New …:" label copied from an example post becomes the source's noun ("New Game:").
      if (draft?.title && channel.platform === 'reddit' && config.source.type === 'site' && !config.source.roundup) draft.title = relabelNewItemTitle(draft.title, config.source.noun);
      return draft;
    };
    let reviewProblem: string | undefined;
    if (draft) {
      const failures: string[] = [];
      const reviewWriter = deps.review ?? engineWriter(job, failures, false, { need: 'review', timeoutMs: 90_000 });
      const revise = strong ?? write;
      const facts_ = [`Name: ${facts.title}`, facts.description, facts.text.slice(0, 4000), ...(facts.launch ? [facts.link, ...facts.extra, facts.launch.editions.length ? facts.link + '?tab=editions' : ''] : []), ...describeResearchedFacts(researched)].filter(Boolean).join('\n');
      const review = async (candidate: Draft) => {
        failures.length = 0;
        const input = {
          system: postReviewPrompt({ companyName: context.companyName, persona: context.persona ?? '', noun: config.source.noun, platform: PLATFORM_LABEL[channel.platform] }),
          user: `# Facts\n${facts_}\n\n# Post\n${candidate.title ? `${candidate.title}\n` : ''}${candidate.body}`,
          maxTokens: 4000,
        };
        const reply = await reviewWriter(input).catch(() => {
          failures.push('The review request failed before returning a verdict.');
          return null;
        });
        const verdict = readPostReview(reply);
        if (!verdict && !failures.length) failures.push(reply ? 'The reviewer returned an invalid verdict.' : 'The reviewer returned no answer.');
        return verdict;
      };
      const lengthIssue = (candidate: Draft) => facts.launch ? launchLengthIssue(composeInput.platform, candidate.body) : null;
      const short = lengthIssue(draft);
      if (short) {
        const expanded = await composePost({ ...composeInput, correction: short, previousDraft: draft }, revise).catch(() => null);
        if (expanded && (!lengthIssue(expanded) || expanded.body.length > draft.body.length)) draft = expanded;
      }
      const tooShort = lengthIssue(draft);
      let prose: Draft = draft;
      draft=finalize(draft);
      let verdict = tooShort ? null : await review(draft);
      const seen = new Set([draft.body]);
      const corrections = new Set<string>();
      const attempts = facts.launch ? 2 : POST_METHOD.maxRewrites;
      for (let attempt = 0; verdict && !verdict.pass && attempt < attempts; attempt++) {
        for (const issue of verdict.problems) corrections.add(issue);
        const patch = facts.launch && verdict.edits && applyReviewEdits(prose.body, verdict.edits);
        let revised: Draft | null = patch ? { ...prose, body: patch } : null;
        if (!revised || lengthIssue(revised) || charCount(revised.body) > PLATFORM_RULES[composeInput.platform].maxChars) {
          const correction = [...corrections, ...(verdict.edits ?? []).map(edit => JSON.stringify(edit))].join('\n');
          revised = await composePost({ ...composeInput, previousDraft: prose, correction }, revise).catch(() => null);
        }
        if (!revised || lengthIssue(revised)) break;
        const next = finalize(revised);
        if (seen.has(next.body) && next.title === draft.title) break;
        seen.add(next.body);
        prose = revised;
        draft = next;
        verdict = await review(draft);
      }
      if (tooShort && !verdict) reviewProblem = tooShort + ' Automatic posting is on hold.';
      else if (!verdict) reviewProblem = `Brand voice and factual review did not complete. ${failures.slice(-2).join(' ')} The draft was not posted.`;
      else if (!verdict.pass) reviewProblem = `Review still needs attention. ${verdict.problems.join(' • ') || 'The suggested changes could not be verified.'}`.slice(0, 1000);
    }
    const launchIssue = facts.launch?.incomplete ? 'Check the game page and editions before posting. Nucleas could not verify the full release details.'
      : facts.launch && !facts.launch.additions.length ? 'No PlayBound additions were verified. Check the game page before posting.' : '';
    const problem = [launchIssue, reviewProblem].filter(Boolean).join(' ');
    const fallback = () => fallbackDraft(channel.platform, facts, config.source.noun);
    out.set(channel.platform, {
      draft: draft ?? (facts.launch ? finalize(fallback()) : fallback()),
      written: Boolean(draft) && !problem,
      ...(problem ? { problem } : {}),
      ...(researched.length ? { researched } : {}),
    });
  }
  return out;
}

function assetsOf(facts: ItemFacts): { kind: 'image' | 'video'; url: string }[] {
  return [
    ...[facts.image, ...facts.images].filter((u): u is string => Boolean(u)).slice(0, 4).map((url) => ({ kind: 'image' as const, url })),
    ...(facts.video ? [{ kind: 'video' as const, url: facts.video }] : []),
  ];
}

// ---------- Posting ----------

/** The company's connected account for a platform, decrypted for the publisher only. */
async function credentialFor(job: JobLike, platform: PublishPlatform): Promise<string | null> {
  const connection = await IntegrationConnection.findOne({ organizationId: job.organizationId, companyId: job.companyId, provider: platform, status: 'connected' }).select('_id').lean<{ _id: Types.ObjectId }>();
  return connection ? readConnectionCredential(job.organizationId, connection._id) : null;
}

type PostOutcome = { ok: true; url: string } | { ok: false; error: PublishError };

async function postTo(job: JobLike, platform: PublishPlatform, input: PostInput, deps: PublishDeps): Promise<PostOutcome> {
  const credential = await credentialFor(job, platform);
  if (!credential) return { ok: false, error: new PublishError('needs_reauth', `${PLATFORM_LABEL[platform]} is not connected for this company. Connect it to post automatically.`) };
  const publish = deps.publish?.[platform] ?? ((c: string, i: PostInput) => DEFAULT_PUBLISHERS[platform]!(c, i, deps.fetcher));
  try {
    return { ok: true, url: (await publish(credential, input)).url };
  } catch (error) {
    return { ok: false, error: error instanceof PublishError ? error : new PublishError('rejected', error instanceof Error ? error.message.slice(0, 300) : 'The post failed.') };
  }
}

function postInput(delivery: { body: string; link?: string | null; assets?: { kind: string; url: string }[] }, facts: { title?: string | null; description?: string | null }, imageRequired = false): PostInput {
  return { imageRequired, text: delivery.body, link: delivery.link ?? null, linkTitle: facts.title ?? '', linkDescription: facts.description ?? '', imageUrl: delivery.assets?.find((a) => a.kind === 'image')?.url ?? null };
}

type AdminPostOutcome = PostOutcome & { screenshot: string | null; warning?: string };

/** Adds one record through the admin form; a changed form is learned again (and saved to the job) once. */
async function postToAdmin(job: JobLike, config: PublishingConfig, values: Record<string, string | boolean>, facts: ItemFacts, context: DraftContext, write: Writer, deps: PublishDeps, reviewed = false): Promise<AdminPostOutcome> {
  if (!reviewed) values = withDealAmounts(config.admin?.fields ?? [], applyAdminFieldRules(config, values, facts.dealValuePct, facts.link, !facts.lesserOffer), facts.dealAmounts);
  // Cards written before the end-date rule existed get it now, when "Add it for me" is used.
  if (config.admin && config.adminDefaultEndDays) values = withDefaultEndDate(config.admin.fields, values, config.adminDefaultEndDays);
  if (!config.admin) return { ok: false, error: new PublishError('rejected', 'This job has no admin form set up.'), screenshot: null };
  const missingRules = (config.adminFieldRules ?? []).filter((rule) => !config.admin!.fields.some((field) => field.key === rule.field));
  if (missingRules.length) return { ok: false, error: new PublishError('rejected', `The admin form is missing configured controls: ${missingRules.map((r) => r.field).join(', ')}. Learn the form again before saving.`), screenshot: null };
  const session = deps.adminSession !== undefined ? deps.adminSession : await adminSessionFor(job.organizationId, String(job.companyId));
  if (!session) return { ok: false, error: new PublishError('needs_reauth', 'The admin session has expired or is missing. Reconnect it in Company → Admin account, then retry this card.'), screenshot: null };
  const outcome = await addRecord({
    session,
    timezone: config.adminTimezone,
    // Reactive forms may recalculate a value after spend/get lose focus. Apply
    // the explicitly mapped percentage last, after every dependent control.
    target: config.adminValueField ? { ...config.admin, fields: [...config.admin.fields].sort((a, b) => Number(a.key === config.adminValueField) - Number(b.key === config.adminValueField)) } : config.admin,
    values,
    browser: deps.admin ?? workerAdminBrowser,
    refill: async (target) => {
      if (reviewed) return Object.keys(values).every(key => target.fields.some(field => field.key === key)) ? values : null;
      const prepared = await prepareAdmin(target, config, facts, context, write);
      return prepared.written ? prepared.values ?? null : null;
    },
  });
  if (outcome.relearned) {
    await Job.updateOne({ _id: job._id }, { $set: { 'publishing.admin': outcome.relearned, 'publishing.notes.admin': `The form changed; Nucleas learned it again on ${new Date().toISOString().slice(0, 10)}.` } });
  }
  if (outcome.ok) {
    return { ok: true, url: outcome.url, screenshot: outcome.screenshot, ...(outcome.verified === false ? { warning: 'The admin accepted this, but Nucleas could not find it there afterwards. Check the site before adding it again.' } : {}) };
  }
  const code = outcome.code === 'needs_reauth' ? 'needs_reauth' : outcome.code === 'unreachable' ? 'unreachable' : 'rejected';
  return { ok: false, error: new PublishError(code, outcome.error), screenshot: outcome.screenshot };
}

/**
 * A channel whose account cannot post (disconnected, or missing permission) is switched to manual so
 * the next run does not fail the same way; the note tells people what to fix.
 */
async function demoteChannel(jobId: Types.ObjectId, platform: PublishPlatform, note: string): Promise<void> {
  const job = await Job.findById(jobId).select('publishing').lean<{ publishing?: unknown }>();
  const config = readConfig(job ?? {});
  if (!config) return;
  const channels = config.channels.map((c) => (c.platform === platform ? { ...c, mode: 'manual' as const } : c));
  await Job.updateOne({ _id: jobId }, { $set: { 'publishing.channels': channels, [`publishing.notes.${platform}`]: note.slice(0, 300) } });
}

// ---------- Runs ----------

async function progress(runId: Types.ObjectId, owner: string, text: string, stage: JobRunProgressStage, percent: number) {
  await heartbeatJobRun(runId, owner, { text, milestone: { stage, percent } }).catch(() => undefined);
}

async function finishRun(runId: Types.ObjectId, owner: string, status: 'completed' | 'needs_review' | 'failed', fields: { output?: JobRunOutput; error?: string }): Promise<boolean> {
  const now = new Date();
  const label = status === 'completed' ? 'Complete' : status === 'needs_review' ? 'Ready for review' : 'Run stopped';
  const saved = await JobRun.updateOne(
    { _id: runId, status: 'running', leaseOwner: owner },
    { $set: { status, ...fields, ...(fields.error ? { error: fields.error.slice(0, 1000) } : {}), finishedAt: now, progressState: { stage: 'complete', label, percent: 100, updatedAt: now } }, $unset: { leaseExpiresAt: '' } }
  );
  return saved.modifiedCount === 1;
}

function record(platform: PublishPlatform, draft: Draft, facts: ItemFacts, extra: Record<string, unknown> = {}) {
  return {
    values: {
      platform: PLATFORM_LABEL[platform],
      ...(draft.title ? { post_title: draft.title } : {}),
      post_copy: draft.body,
      target_url: facts.link ?? '',
      ...(facts.image ? { image_url: facts.image } : {}),
      ...extra,
    },
    sources: facts.link ? [facts.link] : [],
  };
}

type RotationTurn = { wait: string } | { entry: SourceEntry | null };

/**
 * Evergreen rotation: one existing item every N days, oldest first, then start over. The item is the first one in
 * order not yet posted in this pass; a finished pass begins the next (its keys carry the pass number, so every item
 * can be posted again). A saved randomized cadence permits the next eligible local calendar day;
 * ordinary rotations retain their elapsed-day interval.
 */
export async function nextRotationItem(job: JobLike, entries: SourceEntry[], rotation: { everyDays: number; pool?: { url: string; title: string }[] }, cycleSetting: number | undefined, noun: string, now = new Date()): Promise<RotationTurn> {
  const everyDays = rotation.everyDays;
  const last = await PublishItem.findOne({ jobId: job._id, status: 'processed' }).sort({ createdAt: -1 }).select('createdAt').lean<{ createdAt?: Date }>();
  if (last?.createdAt) {
    const saved = await Job.findById(job._id).select('design.schedule').lean<{ design?: { schedule?: unknown } }>();
    const schedule = jobScheduleSchema.safeParse(saved?.design?.schedule);
    const due = schedule.success && schedule.data.randomWindow
      ? nextScheduledAt(schedule.data, last.createdAt, () => 0) ?? new Date(last.createdAt.getTime() + everyDays * 86_400_000)
      : new Date(last.createdAt.getTime() + everyDays * 86_400_000);
    if (now < due) return { wait: `The next ${noun} is due ${due.toISOString().slice(0, 10)}. One ${noun} is posted every ${cadenceLabel(everyDays)}.` };
  }
  // A chosen list is posted in the order given; otherwise every page in the section, oldest first (the source lists newest first).
  const ordered: SourceEntry[] = rotation.pool ? rotation.pool.map((p) => ({ key: p.url, url: p.url, title: p.title, date: null })) : [...entries].reverse();
  if (!ordered.length) return { entry: null };
  let cycle = cycleSetting ?? 1;
  const keyFor = (entry: SourceEntry, pass: number) => (pass > 1 ? `${entry.key}#${pass}` : entry.key);
  const posted = async (pass: number) => new Set((await PublishItem.find({ jobId: job._id, key: { $in: ordered.map((e) => keyFor(e, pass)) } }).select('key').lean<{ key: string }[]>()).map((r) => r.key));
  const seen = await posted(cycle);
  let next = ordered.find((e) => !seen.has(keyFor(e, cycle)));
  if (!next) {
    cycle += 1;
    await Job.updateOne({ _id: job._id }, { $set: { 'publishing.rotationCycle': cycle } });
    next = ordered[0];
  }
  return { entry: { ...next!, key: keyFor(next!, cycle) } };
}

export interface RotationView {
  everyDays: number;
  cycle: number;
  /** True once the list has been chosen or reordered by hand; false while it is every page, oldest first. */
  explicit: boolean;
  /** When the next one is due (ISO), or null when nothing has been posted yet (the first goes at the next check). */
  nextDue: string | null;
  pool: { url: string; title: string; postedAt: string | null; skipped: boolean; next: boolean }[];
  /** Pages in the section that are not in the list, to add. */
  available: { url: string; title: string }[];
  /** Set when the site's page list could not be read (the list shown is what was saved). */
  problem: string | null;
}

/** "how-to-be-a-frugal-gambler" -> "How to be a frugal gambler", for pages whose title is not known yet. */
export function titleFromUrl(url: string): string {
  try {
    const slug = decodeURIComponent(new URL(url).pathname.split('/').filter(Boolean).pop() ?? '').replace(/[-_]+/g, ' ').trim();
    return slug ? slug.charAt(0).toUpperCase() + slug.slice(1) : url;
  } catch {
    return url;
  }
}

/** The rotation as a person edits it: the list in posting order, what is posted, what is next, and what could be added. */
export async function rotationView(job: JobLike, deps: PublishDeps = {}): Promise<RotationView | null> {
  const config = readConfig(job);
  if (!config || config.source.type !== 'site' || !config.source.rotation) return null;
  const rotation = config.source.rotation;
  let pages: { url: string; title: string }[] = [];
  let problem: string | null = null;
  try {
    pages = (await listSitePages(config.source, deps.fetcher)).reverse().map((p) => ({ url: p.url, title: p.title || titleFromUrl(p.url) }));
  } catch {
    problem = 'The site’s page list could not be read right now. The saved list is shown.';
  }
  const cycle = config.rotationCycle ?? 1;
  const keyFor = (url: string, pass: number) => (pass > 1 ? `${url}#${pass}` : url);
  const base = rotation.pool ? rotation.pool.map((p) => ({ url: p.url, title: p.title || pages.find((g) => g.url === p.url)?.title || titleFromUrl(p.url) })) : pages;
  const items = await PublishItem.find({ jobId: job._id, key: { $in: base.map((p) => keyFor(p.url, cycle)) } }).select('key status createdAt').lean<{ key: string; status: string; createdAt?: Date }[]>();
  const byKey = new Map(items.map((i) => [i.key, i]));
  const rows = base.map((p) => {
    const item = byKey.get(keyFor(p.url, cycle));
    return { ...p, postedAt: item?.status === 'processed' ? item.createdAt?.toISOString() ?? null : null, skipped: item?.status === 'skipped', next: false };
  });
  const nextIndex = rows.findIndex((r) => !r.postedAt && !r.skipped);
  const upNext = nextIndex >= 0 ? nextIndex : rows.length ? 0 : -1;
  if (upNext >= 0) rows[upNext]!.next = true;
  const last = await PublishItem.findOne({ jobId: job._id, status: 'processed' }).sort({ createdAt: -1 }).select('createdAt').lean<{ createdAt?: Date }>();
  const planned = await Job.findById(job._id).select('nextRunAt').lean<{ nextRunAt?: Date }>();
  const nextDue = planned?.nextRunAt?.toISOString() ?? (last?.createdAt ? new Date(last.createdAt.getTime() + rotation.everyDays * 86_400_000).toISOString() : null);
  const inList = new Set(base.map((p) => p.url));
  return { everyDays: rotation.everyDays, cycle, explicit: Boolean(rotation.pool), nextDue, pool: rows, available: pages.filter((p) => !inList.has(p.url)), problem };
}

/** Marks everything the source lists right now as already seen, so switching a job on never posts the back catalog. */
export async function takeBaseline(job: JobLike, deps: PublishDeps = {}): Promise<number> {
  const config = readConfig(job);
  if (!config) return 0;
  // An evergreen rotation posts the existing library one item at a time, so nothing counts as already seen.
  if (config.source.type === 'site' && (config.source.rotation || config.source.roundup || config.source.publishedGames)) {
    await Job.updateOne({ _id: job._id }, { $set: { 'publishing.baselineAt': new Date() } });
    return 0;
  }
  const entries = await listEntries(job, config, deps);
  if (entries.length) {
    await PublishItem.bulkWrite(
      entries.map((e) => ({
        updateOne: {
          filter: { jobId: job._id, key: e.key },
          update: { $setOnInsert: { organizationId: job.organizationId, jobId: job._id, companyId: job.companyId, key: e.key, url: e.url ?? undefined, title: e.title.slice(0, 500), publishedAt: e.date ?? undefined, status: 'baseline' } },
          upsert: true,
        },
      })),
      { ordered: false }
    );
  }
  await Job.updateOne({ _id: job._id }, { $set: { 'publishing.baselineAt': new Date() } });
  return entries.length;
}

/**
 * One run of a publishing job (a dry run or an hourly check). The caller holds the run's lease;
 * every write below is guarded by it or is idempotent.
 */
/** One run. Jobs have no per-job cap; only the organization's monthly budget stops them. */
export async function runPublishing(...args: Parameters<typeof runPublishingUncapped>): ReturnType<typeof runPublishingUncapped> {
  return withoutItemCap('run', () => runPublishingUncapped(...args));
}

async function runPublishingUncapped(run: { _id: Types.ObjectId; dryRun: boolean }, owner: string, job: JobLike, deps: PublishDeps = {}): Promise<void> {
  const fail = async (error: string) => {
    const failed = await finishRun(run._id, owner, 'failed', { error });
    if (failed && run.dryRun) await Job.updateOne({ _id: job._id, status: 'testing' }, { $set: { status: 'proposed' } });
  };
  const config = readConfig(job);
  if (!config) return fail('This job’s publishing settings are missing. Archive it and set it up again.');
  if(config.source.type==='video')return fail('This is a prepared video publication. Edit and post its existing cards; create another video in Video Studio.');
  const viewer = await loadCompanyViewer(String(job.createdByUserId));
  const profile = viewer ? await getCompanyProfile(viewer, String(job.companyId)) : null;
  if (config.source.type === 'site' && config.source.publishedGames && !/^(?:https?:\/\/)?(?:www\.)?playbound\.club\/?$/i.test(profile?.domain ?? '')) return fail('Game publication events require the connected PlayBound property.');
  if (!profile) return fail('The company is no longer accessible.');
  const persona = await approvedPersona(job);
  // Social posts must sound like the brand; admin records use the Voice for descriptions when there is one.
  if (!persona && config.channels.some((c) => (SOCIAL_PLATFORMS as readonly string[]).includes(c.platform))) return fail(`Approve ${profile.name}’s Voice first, so posts sound like the brand.`);
  const writeFailures: string[] = [];
  const write = deps.write ?? engineWriter(job, writeFailures);
  const context = { companyName: profile.name, persona, subreddit: profile.subreddit ?? null, strategy: await upstreamContext(job.organizationId, job.companyId).catch(() => ''), failures: writeFailures };
  const noun = config.source.noun;

  await progress(run._id, owner, `Checking for new ${noun}s`, 'preparing', 10);
  const checkedFrom = new Date();
  let entries: SourceEntry[];
  try {
    entries = await listEntries(job, config, deps);
  } catch (error) {
    return fail(`Could not read the source: ${error instanceof Error ? error.message : 'unknown error'}`);
  }
  const rotation = config.source.type === 'site' ? config.source.rotation : undefined;

  // A dry run drafts posts for the newest item and delivers nothing.
  if (run.dryRun) {
    const first = rotation?.pool?.[0];
    const newest = rotation ? (first ? { key: first.url, url: first.url, title: first.title, date: null } : [...entries].reverse()[0]) : entries[0];
    if (!newest) return fail(`No ${noun}s were found to try a sample with.`);
    await progress(run._id, owner, `Writing a format preview using existing content: “${newest.title || newest.key}”`, 'researching', 40);
    let facts: ItemFacts;
    try {
      facts = await factsFor(job, config, newest, deps);
    } catch (error) {
      return fail(`Could not read ${newest.url ?? 'the newest item'}: ${error instanceof Error ? error.message : 'unknown error'}`);
    }
    const promoId = newest.publishedGame && newest.url ? await queueLaunchPromo(job, facts.title, newest.url) : undefined;
    const drafts = await draftAll(job, config, facts, context, write, deps);
    const records: JobRunOutput['records'] = [];
    const gaps: string[] = [];
    for (const c of config.channels) {
      const prepared = drafts.get(c.platform);
      if (!prepared) continue;
      const mode = c.platform === 'admin' ? (c.mode === 'auto' ? 'Adds it automatically' : 'Ready-to-add card') : c.mode === 'auto' ? 'Posts automatically' : 'Ready-to-post card';
      let screenshot: string | null = null;
      if (c.platform === 'admin' && config.admin) {
        // Fill the real form without saving, so the person sees exactly what would be added.
        const session = deps.adminSession !== undefined ? deps.adminSession : await adminSessionFor(job.organizationId, String(job.companyId));
        if (!session) return fail('The admin session has expired or is missing. Log in again (Company → Admin account).');
        const filled = await (deps.admin ?? workerAdminBrowser).fill(session, { url: config.admin.formUrl, fields: config.admin.fields, values: prepared.values ?? {}, submit: false, submitSelector: config.admin.submit.selector }).catch((error: unknown) => ({ error: error instanceof Error ? error.message : 'unknown' }));
        if ('error' in filled && typeof filled.error === 'string') return fail(`Could not open the admin form: ${filled.error}`);
        if ('loggedIn' in filled) {
          if (!filled.loggedIn) return fail('The admin session is no longer signed in. Log in again (Company → Admin account).');
          if (filled.missing.length) gaps.push(`These form fields were not found: ${filled.missing.join(', ')}. The form may have changed; set the job up again.`);
          if (filled.errors.length) gaps.push(...filled.errors);
          screenshot = filled.screenshot;
        }
      }
      records.push(record(c.platform, prepared.draft, facts, { mode, ...(promoId ? { promo_project_id: promoId } : {}), ...(screenshot ? { screenshot } : {}) }));
      if (prepared.problem) gaps.push(prepared.problem);
      else if (!prepared.written) gaps.push(`No model could write the ${PLATFORM_LABEL[c.platform]} post; a plain version from the page is shown.`);
    }
    const admin = config.channels.every((c) => c.platform === 'admin');
    const output: JobRunOutput = {
      records,
      summary: config.source.type === 'site' && config.source.publishedGames ? `Preview using “${facts.title}”. Accept to prepare three reviewable drafts whenever a game is published.` : config.source.type === 'site' && config.source.roundup ? `Weekly roundup preview: ${facts.title}. Nothing was posted. Verified schedule:\n${facts.text}` : admin
        ? `A sample for the newest ${noun}, “${facts.title}”: the form was filled but not saved. Accept to switch the job on: it checks every hour, and only ${noun}s that arrive after that are added.`
        : rotation
          ? `A sample for the first ${noun} in the rotation, “${facts.title}”. Nothing was posted. Accept to switch the job on: it posts this ${noun} at the next scheduled run, then one ${noun} every ${cadenceLabel(rotation.everyDays)}, oldest first, starting over when it reaches the end.`
          : `Format preview using an existing ${noun}, “${facts.title}”. This sample is not a new-publication notification. Nothing was posted. Accept to switch the job on: it checks every hour, and only ${noun}s that appear after that are posted.`,
      gaps,
    };
    await finishRun(run._id, owner, 'needs_review', { output });
    return;
  }

  await releaseExpiredHolds(job, deps).catch((error: unknown) => console.error(`[publishing] job ${job._id} could not release held posts`, error instanceof Error ? error.message : 'unknown'));
  const current = await Job.findById(job._id).select('publishing.baselineAt').lean<{ publishing?: { baselineAt?: Date } }>();
  if (!rotation && !(config.source.type === 'site' && config.source.roundup) && !current?.publishing?.baselineAt) {
    const count = await takeBaseline(job, deps);
    await finishRun(run._id, owner, 'completed', { output: { records: [], summary: `Recorded the ${count} ${noun}${count === 1 ? '' : 's'} that already exist. New ones are posted from now on.`, gaps: [] } });
    return;
  }

  // A game is not complete until each originally requested platform has a delivery
  // record. Even a skipped or uncertain delivery owns its destination permanently.
  const trackLaunch = config.source.type === 'site' && config.source.publishedGames && reliabilityEnabled('LAUNCH', String(job.companyId));
  const policyKey = (settings: PublishingConfig) => createHash('sha256').update(JSON.stringify(settings)).digest('hex');
  const launchCheckpoint = trackLaunch ? { runId: run._id, platforms: config.channels.map(c => c.platform), policy: policyKey(config) } : undefined;
  const partial = new Map<string, { id: Types.ObjectId; previousRun: Types.ObjectId; channels: PublishChannel[]; samePolicy: boolean }>();
  let fresh: SourceEntry[];
  let retryKeys = new Set<string>();
  if (rotation) {
    const turn = await nextRotationItem(job, entries, rotation, config.rotationCycle, noun);
    if ('wait' in turn) {
      await finishRun(run._id, owner, 'completed', { output: { records: [], summary: turn.wait, gaps: [] } });
      return;
    }
    fresh = turn.entry ? [turn.entry] : [];
  } else {
    // Enqueue before deduplication so an interrupted publication can recover its video project.
    if (config.source.type === 'site' && config.source.publishedGames) {
      for (const entry of entries) if (entry.url && entry.publishedGame) await queueLaunchPromo(job, entry.title, entry.url);
    }
    const seen = await PublishItem.find({ jobId: job._id, key: { $in: entries.map((e) => e.key) } })
      .select('key url status skipReason launchCheckpoint').lean();
    if (launchCheckpoint) {
      const open = seen.filter(item => item.status === 'processed' && item.launchCheckpoint);
      const deliveries = open.length ? await PublishDelivery.find({
        organizationId: job.organizationId, jobId: job._id, companyId: job.companyId, itemId: { $in: open.map(item => item._id) },
      }).select('itemId platform').lean() : [];
      for (const item of open) {
        const saved = item.launchCheckpoint!;
        const entry = entries.find(row => row.key === item.key);
        if (!entry?.publishedGame || entry.url !== item.url || !saved.runId) continue;
        const claimed = new Set(deliveries.filter(row => row.itemId.equals(item._id)).map(row => row.platform));
        const channels = config.channels.filter(c => saved.platforms.includes(c.platform) && !claimed.has(c.platform));
        if (channels.length) partial.set(item.key, { id: item._id, previousRun: saved.runId, channels, samePolicy: saved.policy === launchCheckpoint.policy });
      }
    }
    const byKey = new Map(seen.map((row) => [row.key, row]));
    retryKeys = new Set(seen.filter((row) => row.status === 'skipped' && /^Could not read /i.test(row.skipReason ?? '') && /(?:aborted due to timeout|timed? out|returned (?:408|429|5\d\d)\b)/i.test(row.skipReason ?? '')).map((row) => row.key));
    // A transient page-read failure must not permanently discard a real
    // publication. Retry only those pages; baseline, burst and intentional
    // skips remain final. Claiming below still prevents duplicate deliveries.
    fresh = entries.filter((e) => !byKey.has(e.key) || retryKeys.has(e.key) || partial.has(e.key)).reverse(); // oldest first
  }

  // Counted by email: one email with several packages is not a flood.
  if (!rotation && !(config.source.type === 'site' && config.source.publishedGames) && new Set(fresh.filter((entry) => !retryKeys.has(entry.key)).map((entry) => sourceItemId(entry.key))).size > MAX_NEW_PER_RUN) {
    const newEntries = fresh.filter((entry) => !retryKeys.has(entry.key));
    await PublishItem.bulkWrite(
      newEntries.map((e) => ({
        updateOne: {
          filter: { jobId: job._id, key: e.key },
          update: { $setOnInsert: { organizationId: job.organizationId, jobId: job._id, companyId: job.companyId, key: e.key, url: e.url ?? undefined, title: e.title.slice(0, 500), publishedAt: e.date ?? undefined, status: 'skipped', skipReason: 'Arrived in a burst; treated as a site change.' } },
          upsert: true,
        },
      })),
      { ordered: false }
    );
    const summary = `${newEntries.length} new ${noun}s appeared at once, which looks like a site change rather than new releases. They were recorded and not posted.`;
    // Keep the skipped batch reviewable instead of sending an out-of-band email.
    await finishRun(run._id, owner, 'needs_review', { output: { records: [], summary, gaps: [summary] } });
    return;
  }

  const records: JobRunOutput['records'] = [];
  const ready: string[] = [];
  const problems: string[] = [];
  let needsRunReview = false;
  let posted = 0;
  let repeats = 0;
  for (const [index, entry] of fresh.entries()) {
    await progress(run._id, owner, `Working on “${entry.title || entry.key}”`, 'researching', 20 + Math.round((index / Math.max(fresh.length, 1)) * 70));
    // The same offer in another email (a reminder, a resend) is recorded once and not added again.
    const repeat = entry.dedupe
      ? await PublishItem.exists({ jobId: job._id, dedupeKey: entry.dedupe, status: 'processed', createdAt: { $gte: new Date(Date.now() - DEDUPE_DAYS * 86_400_000) } })
      : null;
    // Claim the item first: a second run that races this one finds it and moves on.
    const retry = retryKeys.has(entry.key)
      ? await PublishItem.findOne({ jobId: job._id, key: entry.key, status: 'skipped', skipReason: /^Could not read / }).select('_id').lean<{ _id: Types.ObjectId }>()
      : null;
    const resume = partial.get(entry.key);
    if (resume && !resume.previousRun.equals(run._id) && await JobRun.exists({ _id: resume.previousRun, jobId: job._id, status: 'running' })) {
      // Leave the publication cursor behind the in-flight release.
      problems.push('A previous run is still preparing this release.');
      continue;
    }
    const claim = resume
      ? await PublishItem.updateOne({ _id: resume.id, jobId: job._id, status: 'processed', 'launchCheckpoint.runId': resume.previousRun },
          { $set: { 'launchCheckpoint.runId': run._id } })
      : retry
      ? await PublishItem.updateOne({ _id: retry._id, status: 'skipped', skipReason: /^Could not read / }, {
          $set: { ...(launchCheckpoint ? { launchCheckpoint } : {}), status: repeat ? 'skipped' : 'processed', ...(repeat ? { skipReason: 'The same deal as an earlier email.' } : {}) },
          ...(!repeat ? { $unset: { skipReason: '' } } : {}),
        })
      : await PublishItem.updateOne(
          { jobId: job._id, key: entry.key },
          { $setOnInsert: {
            organizationId: job.organizationId, jobId: job._id, companyId: job.companyId, key: entry.key, url: entry.url ?? undefined, title: entry.title.slice(0, 500), publishedAt: entry.date ?? undefined,
            ...(launchCheckpoint ? { launchCheckpoint } : {}),
            ...(entry.dedupe ? { dedupeKey: entry.dedupe } : {}),
            ...(repeat ? { status: 'skipped', skipReason: 'The same deal as an earlier email.' } : { status: 'processed' }),
          } },
          { upsert: true }
        );
    if (resume ? !claim.matchedCount : retry ? !claim.modifiedCount : !claim.upsertedId) continue;
    if (rotation) {
      const stored = await Job.findById(job._id).select('design.schedule').lean<{ design?: { schedule?: unknown } }>();
      const parsed = jobScheduleSchema.safeParse(stored?.design?.schedule);
      const timezone = parsed.success ? parsed.data.timezone ?? 'UTC' : 'UTC';
      const now = new Date();
      const parts = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now);
      const part = (type: string) => parts.find(p => p.type === type)!.value;
      const schedule = { kind: 'daily' as const, everyDays: rotation.everyDays, time: parsed.success ? parsed.data.time ?? '09:00' : '09:00', timezone, anchorDate: `${part('year')}-${part('month')}-${part('day')}`, ...(parsed.success && parsed.data.randomWindow ? { randomWindow: parsed.data.randomWindow } : {}) };
      // Only a newly claimed article draws the next time; UI reads and cron polls never re-randomize it.
      await Job.updateOne({ _id: job._id }, { $set: { 'design.schedule': schedule, nextRunAt: nextScheduledAt(schedule, now) } });
    }
    if (repeat) {
      repeats += 1;
      continue;
    }
    const itemId = resume?.id ?? retry?._id ?? claim.upsertedId as Types.ObjectId;
    let facts: ItemFacts;
    try {
      facts = await factsFor(job, config, entry, deps);
    } catch (error) {
      const reason = `Could not read ${entry.url ?? entry.key}: ${error instanceof Error ? error.message : 'unknown error'}`.slice(0, 300);
      if (!resume) await PublishItem.updateOne({ _id: itemId }, { $set: { status: 'skipped', skipReason: reason } });
      problems.push(reason);
      needsRunReview = true;
      continue;
    }
    await PublishItem.updateOne({ _id: itemId }, { $set: { title: facts.title.slice(0, 500), facts: { title: facts.title, description: facts.description, text: facts.text, image: facts.image ?? undefined, images: facts.images, video: facts.video ?? undefined } } });
    // A promo approved during the trial can already be ready when these delivery cards are created.
    let approvedVideoId: Types.ObjectId | undefined;
    if (entry.publishedGame && entry.url) {
      const { VideoProject, VideoFile } = await import('@/lib/models/VideoStudio');
      const projectId = launchProjectId(String(job._id),entry.url);
      const scope = {organizationId:job.organizationId,companyId:job.companyId};
      const project = await VideoProject.findOne({...scope,_id:projectId}).select('sourceId').lean();
      if(project?.sourceId) approvedVideoId = (await VideoFile.findOne({...scope,projectId,sourceId:project.sourceId,kind:'render',state:'complete',extension:'mp4',approvedAt:{$exists:true}}).sort({approvedAt:-1}).select('_id').lean())?._id;
    }
    const channels = resume?.channels ?? (isBestOffer(entry.key) ? config.channels : config.channels.filter((c) => c.platform === 'admin'));
    const drafts = await draftAll(job, { ...config, channels }, facts, context, write, deps);
    const waitsForReddit = holdsForReddit(config, channels);
    for (const channel of channels) {
      const prepared = drafts.get(channel.platform);
      if (!prepared) {
        if (launchCheckpoint) problems.push('Waiting for the ' + PLATFORM_LABEL[channel.platform] + ' draft.');
        continue;
      }
      if (launchCheckpoint) {
        const currentJob = await Job.findOne({ _id: job._id, organizationId: job.organizationId, companyId: job.companyId, status: { $in: ['ready', 'active'] } }).select('publishing').lean();
        const currentConfig = currentJob && readConfig(currentJob);
        if (!currentConfig || policyKey(currentConfig) !== launchCheckpoint.policy) return fail('Publishing settings changed. The remaining drafts were paused.');
        if (!await JobRun.exists({ _id: run._id, jobId: job._id, status: 'running', leaseOwner: owner })) return;
        if (await PublishDelivery.exists({ itemId, platform: channel.platform })) continue;
      }
      const { draft, written } = prepared;
      const held = written && waitsForReddit && HELD_PLATFORMS.includes(channel.platform);
      // Unreviewed or rejected copy must never enter a timed automatic release.
      const auto = (!resume || resume.samePolicy) && channel.mode === 'auto' && written && !held && !MANUAL_ONLY.includes(channel.platform);
      const delivery = await PublishDelivery.create({
        organizationId: job.organizationId,
        jobId: job._id,
        companyId: job.companyId,
        itemId,
        platform: channel.platform,
        ...(approvedVideoId ? { videoFileId: approvedVideoId } : {}),
        mode: channel.mode,
        status: auto ? 'publishing' : 'ready',
        ...(draft.title ? { title: draft.title } : {}),
        body: draft.body,
        ...(facts.link ? { link: facts.link } : {}),
        assets: channel.platform === 'admin' ? [] : assetsOf(facts),
        ...(prepared.values ? { values: prepared.values } : {}),
        ...(prepared.researched?.length ? { researched: prepared.researched } : {}),
        ...(channel.platform === 'reddit' && waitsForReddit ? { draftBody: [draft.title, draft.body].filter(Boolean).join('\n') } : {}),
        ...(held ? { heldFor: 'reddit', holdUntil: new Date(Date.now() + POST_METHOD.holdForRedditHours * 3600_000) } : {}),
        // The reason is kept for review cards too, so a card is never silently empty.
        ...(!written ? { error: prepared.problem ?? (channel.mode === 'auto' ? 'Nucleas could not write this post, so it was not posted automatically. Check it and post it by hand.' : 'No model wrote this, so it shows the plain facts. Check it before posting.') } : {}),
      });
      if (held) {
        records.push(record(channel.platform, draft, facts, { delivery_id: String(delivery._id), status: 'Waiting for the Reddit post' }));
        continue;
      }
      if (!auto) {
        ready.push(`${PLATFORM_LABEL[channel.platform]}: ${facts.title}`);
        records.push(record(channel.platform, draft, facts, { delivery_id: String(delivery._id), status: 'Ready to post' }));
        continue;
      }
      const outcome: PostOutcome & { screenshot?: string | null; warning?: string } = channel.platform === 'admin'
        ? await postToAdmin(job, config, prepared.values ?? {}, facts, context, write, deps)
        : await postTo(job, channel.platform, postInput(delivery, facts, Boolean(config.image)), deps);
      const shot = outcome.screenshot ? { screenshot: outcome.screenshot } : {};
      if (outcome.ok) {
        posted += 1;
        await PublishDelivery.updateOne({ _id: delivery._id }, { $set: { status: 'posted', postedUrl: outcome.url, postedAt: new Date(), ...shot, ...(outcome.warning ? { error: outcome.warning } : {}) } });
        if (outcome.warning) { problems.push(`${facts.title}: ${outcome.warning}`); needsRunReview = true; }
        records.push({ ...record(channel.platform, draft, facts, { status: 'Posted', posted_url: outcome.url }), sources: [outcome.url, ...(facts.link ? [facts.link] : [])] });
        continue;
      }
      if (outcome.error.uncertain) {
        const message = 'Check whether the destination received the post. ' + outcome.error.message;
        await PublishDelivery.updateOne({ _id: delivery._id, status: 'publishing' }, { $set: { status: 'uncertain', error: message.slice(0, 1000), ...shot } });
        problems.push(message);
        records.push(record(channel.platform, draft, facts, { delivery_id: String(delivery._id), status: 'Awaiting delivery confirmation' }));
        continue;
      }
      // Not lost: the post becomes a card a person can post by hand (or retry once the account is fixed).
      await PublishDelivery.updateOne({ _id: delivery._id }, { $set: { status: 'ready', error: `Could not ${channel.platform === 'admin' ? 'add it' : 'post'} automatically: ${outcome.error.message}`.slice(0, 1000), ...shot } });
      ready.push(`${PLATFORM_LABEL[channel.platform]}: ${facts.title} (automatic post failed)`);
      records.push(record(channel.platform, draft, facts, { delivery_id: String(delivery._id), status: 'Ready to post (automatic post failed)' }));
      if (outcome.error.code === 'needs_reauth' || outcome.error.code === 'needs_permission') {
        await demoteChannel(job._id, channel.platform, outcome.error.message);
        problems.push(`${PLATFORM_LABEL[channel.platform]} was switched to manual: ${outcome.error.message}`);
      } else {
        problems.push(`${PLATFORM_LABEL[channel.platform]}: ${outcome.error.message}`);
      }
    }
    if (launchCheckpoint && channels.every(c => drafts.has(c.platform))) {
      await PublishItem.updateOne({ _id: itemId, 'launchCheckpoint.runId': run._id }, { $unset: { launchCheckpoint: '' } });
    }
  }

  const handled = fresh.length - repeats;
  const newWord = rotation ? 'evergreen ' : 'new ';
  const summary = handled
    ? `${handled} ${newWord}${noun}${handled === 1 ? '' : 's'}. ${posted} ${posted === 1 ? 'was' : 'were'} published or added${ready.length ? `, ${ready.length} ready to do by hand` : ''}.${repeats ? ` ${repeats} repeat${repeats === 1 ? '' : 's'} of earlier ${noun}s skipped.` : ''}`
    : repeats ? `No new ${noun}s (${repeats} repeat${repeats === 1 ? '' : 's'} of earlier ones skipped).` : `No new ${noun}s. Checked ${entries.length} eligible source item${entries.length === 1 ? '' : 's'}; ${entries.length - fresh.length} already handled.`;
  const sourceNote = config.source.type === 'site' ? '' : ' This checks saved deals from the inbox scanner, not new email. The inbox scanner runs separately.';
  // Deliveries already produce their own notifications. Problems without a pending delivery
  // (unreadable source pages or warnings after a successful save) need a reviewable run as well.
  const finished = await finishRun(run._id, owner, needsRunReview ? 'needs_review' : 'completed', { output: { records, summary: summary + sourceNote, gaps: problems.slice(0, 20) } });
  if (finished && !problems.length && config.source.type === 'site' && config.source.publishedGames) {
    const checkpoint = job.publishing as { baselineAt?: Date; launchCursor?: Date };
    const start = new Date(checkpoint.launchCursor ?? checkpoint.baselineAt ?? checkedFrom);
    const cursor = new Date(Math.min(checkedFrom.getTime(), start.getTime() + 90 * 86400000));
    await Job.updateOne({ _id: job._id }, { $max: { 'publishing.launchCursor': cursor } });
  }
}

// ---------- People acting on deliveries ----------

export type DeliveryResult = { ok: true } | { ok: false; status: 400 | 404 | 409; error: string };

function deliveryFilter(job: { _id: Types.ObjectId; organizationId: Types.ObjectId }, deliveryId: string) {
  return Types.ObjectId.isValid(deliveryId) ? { _id: new Types.ObjectId(deliveryId), jobId: job._id, organizationId: job.organizationId } : null;
}

const HELD_PLATFORMS: readonly PublishPlatform[] = ['facebook', 'bluesky'];

/** Posts about a new item with a Reddit card: the others wait for it, so the person's edits there reach them too. */
function holdsForReddit(config: PublishingConfig, channels: PublishChannel[]): boolean {
  return !(config.source.type === 'site' && config.source.publishedGames) && postMethod(config.source).strongWriting && !(config.source.type === 'site' && config.source.rotation) && channels.some((channel) => channel.platform === 'reddit') && channels.some((channel) => HELD_PLATFORMS.includes(channel.platform));
}

/** A held post rewritten to take on the person's Reddit edits, or null if that could not be done. */
async function withRedditEdits(job: JobLike, platform: PublishPlatform, body: string, reddit: { before: string; after: string }, deps: PublishDeps): Promise<string | null> {
  if (platform !== 'facebook' && platform !== 'bluesky') return null;
  const persona = await brandVoiceContext(job.organizationId, job.companyId);
  if (!persona) return null;
  const write = deps.write ?? engineWriter(job, undefined, true, { need: POST_METHOD.writerNeed, timeoutMs: POST_METHOD.writerTimeoutMs });
  const system = `${followEditsPrompt(platform)}\n\n${persona}`;
  const user = `# Reddit post as written\n${reddit.before}\n\n# Reddit post as the person posted it\n${reddit.after}\n\n# ${PLATFORM_LABEL[platform]} post to change\n${body}`;
  let reply = await write({ system, user, maxTokens: 3000 }).catch(() => null);
  // Bluesky has a hard limit: an overlong rewrite is asked for once more, shorter, rather than cut mid-thought.
  const limit = PLATFORM_RULES[platform].maxChars;
  const length = draftLength(platform, reply);
  if (length > limit) {
    const shorter = await write({ system, user: `${user}\n\nYour last version was ${length} characters. Keep it under ${limit} characters, keeping the person's changes.`, maxTokens: 3000 }).catch(() => null);
    reply = shorter;
  }
  if (!reply || draftLength(platform, reply) > limit) return null;
  const draft = parseDraft(platform, reply);
  if (!draft) return null;
  const review = deps.review ?? engineWriter(job, undefined, true, { need: 'review' });
  const verdict = readPostReview(await review({
    system: postReviewPrompt({ companyName: 'this company', persona, noun: 'update', platform: PLATFORM_LABEL[platform] }),
    user: `# Source copy and human corrections (do not add unsupported claims)\n${user}\n\n# Revised post\n${draft.body}`,
    maxTokens: 1500,
  }).catch(() => null));
  return verdict?.pass ? draft.body : null;
}

/**
 * The Reddit card was posted or skipped, or the wait ran out: the posts held for it go out. When the person edited the
 * Reddit post, each held post takes on the same edits first. One the person already edited is left as they wrote it.
 * A post whose edits could not be applied stays a card, so nothing goes out that misses the person's changes.
 */
export async function releaseHeldPosts(job: JobLike, itemId: Types.ObjectId, userId: string, reddit: { before: string; after: string } | null, deps: PublishDeps = {}): Promise<void> {
  const held = await PublishDelivery.find({ itemId, organizationId: job.organizationId, heldFor: 'reddit', status: 'ready' }).lean();
  await Promise.all(held.map(async (delivery) => {
    // Claimed first, so a second release (the hourly run and a person at once) cannot post it twice.
    const claimed = await PublishDelivery.findOneAndUpdate({ _id: delivery._id, heldFor: 'reddit', status: 'ready' }, { $unset: { heldFor: '', holdUntil: '' } }, { new: true }).lean();
    if (!claimed) return;
    // Older cards may already be in the timed queue with a failed review.
    if (claimed.error) return;
    if (reddit && !claimed.voiceExample && !claimed.editedByPerson) {
      const body = await withRedditEdits(job, claimed.platform as PublishPlatform, claimed.body, reddit, deps);
      if (!body) {
        await PublishDelivery.updateOne({ _id: claimed._id, status: 'ready' }, { $set: { error: 'Nucleas could not apply and verify your Reddit edits against the approved Voice, so this post was kept for human review. Check it before posting.' } });
        return;
      }
      await PublishDelivery.updateOne({ _id: claimed._id, status: 'ready' }, { $set: { body }, $unset: { error: '' } });
    }
    if (claimed.mode !== 'auto') return;
    const result = await postDeliveryNow(job, String(claimed._id), userId, deps).catch((error: unknown) => ({ ok: false as const, error: error instanceof Error ? error.message : 'unknown' }));
    if (!result.ok) console.error(`[publishing] job ${job._id} could not post ${claimed.platform} after Reddit`, result.error);
  }));
}

/** Posts still waiting for a Reddit card nobody handled go out as written. */
async function releaseExpiredHolds(job: JobLike, deps: PublishDeps): Promise<void> {
  const expired = await PublishDelivery.find({ jobId: job._id, organizationId: job.organizationId, heldFor: 'reddit', status: 'ready', holdUntil: { $lte: new Date() } }).select('itemId').lean();
  for (const itemId of new Set(expired.map((row) => String(row.itemId)))) {
    await releaseHeldPosts(job, new Types.ObjectId(itemId), String(job.createdByUserId), null, deps);
  }
}

/** The Reddit card's edits, when the person changed it, for the posts held for it. */
async function redditEdits(delivery: { platform: string; title?: string | null; body: string; draftBody?: string | null }): Promise<{ before: string; after: string } | null> {
  if (delivery.platform !== 'reddit' || !delivery.draftBody) return null;
  const before = delivery.draftBody;
  const after = [delivery.title, delivery.body].filter(Boolean).join('\n');
  return before.replace(/\s+/g, ' ').trim() === after.replace(/\s+/g, ' ').trim() ? null : { before, after };
}

/** Someone posted a ready card by hand. The link is optional; it is kept so the post can be found later. */
export async function markPosted(job: JobLike, deliveryId: string, userId: string, postedUrl?: string, deps: PublishDeps = {}): Promise<DeliveryResult> {
  const result = await markPostedOnly(job, deliveryId, userId, postedUrl);
  if (result.ok) await finishMarkedPost(job, deliveryId, userId, deps);
  return result;
}

export async function finishMarkedPost(job: JobLike, deliveryId: string, userId: string, deps: PublishDeps = {}) {
  await afterReddit(job, deliveryId, userId, true, deps);
  if (readConfig(job)?.source.type === 'video') await (await import('@/lib/video/delivery')).finishVideoPublication(job._id,job.organizationId);
}

async function afterReddit(job: JobLike, deliveryId: string, userId: string, posted: boolean, deps: PublishDeps): Promise<void> {
  const filter = deliveryFilter(job, deliveryId);
  const delivery = filter ? await PublishDelivery.findOne(filter).lean() : null;
  if (delivery?.platform !== 'reddit') return;
  await releaseHeldPosts(job, delivery.itemId, userId, posted ? await redditEdits(delivery) : null, deps).catch((error: unknown) => {
    console.error(`[publishing] job ${job._id} could not release posts held for Reddit`, error instanceof Error ? error.message : 'unknown');
  });
}

export async function markPostedOnly(job: { _id: Types.ObjectId; organizationId: Types.ObjectId }, deliveryId: string, userId: string, postedUrl?: string): Promise<DeliveryResult> {
  const filter = deliveryFilter(job, deliveryId);
  if (!filter) return { ok: false, status: 404, error: 'Post not found.' };
  let url: string | undefined;
  if (postedUrl?.trim()) {
    try {
      const parsed = new URL(postedUrl.trim());
      if (parsed.protocol !== 'https:') throw new Error('https only');
      url = parsed.toString().slice(0, 2000);
    } catch {
      return { ok: false, status: 400, error: 'That link does not look right. Paste the post’s https address, or leave it empty.' };
    }
  }
  const candidate = await PublishDelivery.findOne({ ...filter, $or:[{status:{$in:['ready','uncertain']}},{status:'failed',videoFileId:{$exists:true}}] }).lean();
  const config = readConfig((await Job.findById(job._id).select('publishing').lean()) ?? {});
  const dealProblem = candidate ? await deliveryDealProblem(candidate, config) : null;
  if (dealProblem) return { ok: false, status: 409, error: dealProblem };
  const update = { $set: { status: 'posted', postedAt: new Date(), postedByUserId: new Types.ObjectId(userId), ...(url ? { postedUrl: url } : {}) }, $unset: { error: '' } };
  if (candidate?.platform === 'reddit' && config?.redditDealPolicy) {
    return withRedditDealLock(candidate, async (session): Promise<DeliveryResult> => {
      const blocked = await redditDealBlock(candidate, config.redditDealPolicy!.timezone, new Date(), session);
      if (blocked) return { ok: false, status: 409, error: blocked };
      const done = await PublishDelivery.updateOne({ ...filter, $or:[{status:{$in:['ready','uncertain']}},{status:'failed',videoFileId:{$exists:true}}] }, update, { session });
      return done.modifiedCount ? { ok: true } : { ok: false, status: 409, error: 'Someone already handled this post.' };
    });
  }
  const done = await PublishDelivery.updateOne({ ...filter, $or:[{status:{$in:['ready','uncertain']}},{status:'failed',videoFileId:{$exists:true}}] }, update);
  return done.modifiedCount ? { ok: true } : { ok: false, status: 409, error: 'Someone already handled this post.' };
}

export async function skipDelivery(job: JobLike, deliveryId: string, userId: string, deps: PublishDeps = {}): Promise<DeliveryResult> {
  const filter = deliveryFilter(job, deliveryId);
  if (!filter) return { ok: false, status: 404, error: 'Post not found.' };
  const done = await PublishDelivery.updateOne({ ...filter, $or:[{status:{$in:['ready','uncertain']}},{status:'failed',videoFileId:{$exists:true}}] }, { $set: { status: 'skipped', postedByUserId: new Types.ObjectId(userId) }, $unset: { heldFor: '', holdUntil: '' } });
  if (!done.modifiedCount) return { ok: false, status: 409, error: 'Someone already handled this post.' };
  // Skipping Reddit is not a reason to hold the others back.
  await afterReddit(job, deliveryId, userId, false, deps);
  if (readConfig(job)?.source.type === 'video') await (await import('@/lib/video/delivery')).finishVideoPublication(job._id,job.organizationId);
  return { ok: true };
}

/** Remove skipped cards from history without deleting their deduplication records. */
export async function removeSkippedDelivery(job: JobLike, deliveryId: string, userId: string): Promise<DeliveryResult> {
  const filter = deliveryFilter(job, deliveryId);
  if (!filter) return { ok: false, status: 404, error: 'Post not found.' };
  const result = await PublishDelivery.updateOne({ ...filter, status: 'skipped', dismissedAt: { $exists: false } }, {
    $set: { dismissedAt: new Date(), dismissedByUserId: new Types.ObjectId(userId) },
  });
  if (result.matchedCount || await PublishDelivery.exists({ ...filter, status: 'skipped', dismissedAt: { $exists: true } })) return { ok: true };
  return { ok: false, status: 409, error: 'Only skipped results can be removed from history. Refresh to see its current status.' };
}

/** Edit a card's text before it is posted. */
export async function editDelivery(job: { _id: Types.ObjectId; organizationId: Types.ObjectId }, deliveryId: string, change: { title?: string; body?: string; values?: unknown }): Promise<DeliveryResult> {
  const filter = deliveryFilter(job, deliveryId);
  if (!filter) return { ok: false, status: 404, error: 'Post not found.' };
  if (change.values !== undefined) {
    const [delivery, currentJob] = await Promise.all([PublishDelivery.findOne({ ...filter, status: 'ready' }).lean(), Job.findOne({ _id: job._id, organizationId: job.organizationId }).select('publishing').lean()]);
    if (!delivery || delivery.platform !== 'admin') return { ok: false, status: 409, error: 'This admin card was already handled or is unavailable.' };
    const config = currentJob ? readConfig(currentJob) : null;
    if (!config?.admin || !change.values || typeof change.values !== 'object' || Array.isArray(change.values)) return { ok: false, status: 400, error: 'Valid admin fields are required.' };
    const entries = Object.entries(change.values);
    if (JSON.stringify(change.values).length > 100000) return { ok: false, status: 400, error: 'The edited fields are too large.' };
    for (const [key, value] of entries) {
      const field = config.admin.fields.find(field => field.key === key && field.type !== 'file');
      if (!field || (typeof value !== 'string' && typeof value !== 'boolean')) return { ok: false, status: 400, error: 'An edited field is not supported by this form.' };
      const text = String(value).trim();
      if (text.length > 40000 || (field.type === 'checkbox' && typeof value !== 'boolean') || (field.type !== 'checkbox' && typeof value !== 'string')) return { ok: false, status: 400, error: `${field.label}: invalid value.` };
      if (text && field.type === 'number' && !Number.isFinite(Number(text))) return { ok: false, status: 400, error: `${field.label}: enter a number.` };
      if (text && field.type === 'url') { try { if (!['http:', 'https:'].includes(new URL(text).protocol)) throw new Error(); } catch { return { ok: false, status: 400, error: `${field.label}: enter a valid web URL.` }; } }
      if (text && ['date','datetime-local'].includes(field.type) && (!/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2})?$/.test(text) || !Number.isFinite(Date.parse(text)))) return { ok: false, status: 400, error: `${field.label}: enter a valid date.` };
      if (text && field.options?.length && !field.options.some(option => option.value === value)) return { ok: false, status: 400, error: `${field.label}: select one of the available choices.` };
    }
    const values = Object.fromEntries(entries);
    const titleField = config.admin.fields.find(field => /^(title|name)$/i.test(field.label.trim()) || /^(title|name)$/i.test(field.key));
    for (const field of config.admin.fields.filter(field => /^slug$/i.test(field.label.trim()) || /^slug$/i.test(field.key))) {
      if (titleField) {
        const slug = titleSlug(values[titleField.key]);
        if (!slug) return { ok: false, status: 400, error: 'Enter a title that can be used as the deal URL.' };
        values[field.key] = slug;
      } else if (delivery.values?.[field.key] !== undefined) values[field.key] = delivery.values[field.key];
    }
    for (const field of config.admin.fields.filter(field => /\bcasino\b/i.test(`${field.key.replaceAll('_', ' ')} ${field.label}`))) {
      if (field.key in values && values[field.key] !== delivery.values?.[field.key]) return { ok: false, status: 400, error: 'Casino cannot be changed from the review panel.' };
      if (delivery.values?.[field.key] !== undefined) values[field.key] = delivery.values[field.key];
    }
    for (const field of config.admin.fields) if (field.required && field.type !== 'checkbox' && field.type !== 'file' && !String(values[field.key] ?? '').trim()) return { ok: false, status: 400, error: `${field.label}: this field is required.` };
    const copy = config.admin.fields.filter(field => /^(title|headline|body|description|caption|notes|summary|copy)$/i.test(field.key) && typeof values[field.key] === 'string');
    const example = editorialExample(copy.map(field => delivery.values?.[field.key] ?? '').join('\n'), copy.map(field => values[field.key]).join('\n'));
    const saved = await PublishDelivery.updateOne({ ...filter, status: 'ready', updatedAt: delivery.updatedAt }, { $set: { values, valuesReviewed: true, ...(example ? { voiceExample: example } : {}) }, $unset: { screenshot: '', error: '' } });
    return saved.modifiedCount ? { ok: true } : { ok: false, status: 409, error: 'This card changed. Refresh before editing it again.' };
  }
  const body = change.body?.trim();
  if (body !== undefined && !body) return { ok: false, status: 400, error: 'The post cannot be empty.' };
  const set: Record<string, string> = {};
  if (body !== undefined) set.body = body.slice(0, 40000);
  if (change.title !== undefined) set.title = change.title.trim().slice(0, 300);
  if (!Object.keys(set).length) return { ok: false, status: 400, error: 'Nothing to change.' };
  // Editing copy does not authorize retrying a video whose delivery is uncertain.
  const editable = { ...filter, $or: [{ status: 'ready' }, { status: 'failed', videoFileId: { $exists: true } }] };
  const delivery = await PublishDelivery.findOne(editable).select('title body updatedAt').lean();
  if (!delivery) return { ok: false, status: 409, error: 'This post was already handled.' };
  const before = [delivery.title, delivery.body].filter(Boolean).join('\n');
  const after = [set.title ?? delivery.title, set.body ?? delivery.body].filter(Boolean).join('\n');
  const example = editorialExample(before, after);
  const done = await PublishDelivery.updateOne({ ...editable, updatedAt: delivery.updatedAt }, { $set: { ...set, ...(after !== before ? { editedByPerson: true } : {}), ...(example ? { voiceExample: example } : {}) } });
  return done.matchedCount ? { ok: true } : { ok: false, status: 409, error: 'This post changed. Refresh before editing again.' };
}

/** Post a ready card through the platform's API now (after an account is fixed, or instead of copying by hand). */
async function deliveryDealProblem(delivery: { itemId: Types.ObjectId; organizationId: Types.ObjectId }, config: PublishingConfig | null): Promise<string | null> {
  const item = await PublishItem.findOne({ _id: delivery.itemId, organizationId: delivery.organizationId }).select('key').lean();
  const emailId = item ? sourceItemId(item.key) : '';
  if (!item || !Types.ObjectId.isValid(emailId)) return null;
  const email = await WatchItem.findOne({ _id: emailId, organizationId: delivery.organizationId }).select('subject text summary keyPoints bestDeal offers').lean();
  return email ? publicDealProblem({ ...email, bestDeal: dealForKey(email, item.key) }, requiresCasinoOffer(config)) : null;
}

export async function postDeliveryNow(job: JobLike, deliveryId: string, userId: string, deps: PublishDeps = {}): Promise<DeliveryResult> {
  const filter = deliveryFilter(job, deliveryId);
  if (!filter) return { ok: false, status: 404, error: 'Post not found.' };
  const candidate = await retryDatabaseRead('publishing.delivery', () => PublishDelivery.findOne({ ...filter, status: 'ready' }).lean().exec());
  const currentJob = await retryDatabaseRead('publishing.settings', () => Job.findOne({ _id: job._id, organizationId: job.organizationId }).select('publishing').lean().exec());
  const socialConfig = currentJob ? readConfig(currentJob) : null;
  if (candidate && candidate.platform !== 'admin' && socialConfig?.source.type === 'mailbox' && socialConfig.minimumSocialValuePct !== undefined) {
    const source = await PublishItem.findOne({ _id: candidate.itemId, organizationId: job.organizationId }).select('key').lean();
    const emailId = source ? sourceItemId(source.key) : '';
    const email = source && Types.ObjectId.isValid(emailId) ? await WatchItem.findOne({ _id: new Types.ObjectId(emailId), organizationId: job.organizationId }).select('bestDeal offers').lean<{ bestDeal?: DealMetrics; offers?: DealMetrics[] }>() : null;
    const sourceDeal = email && source ? dealForKey(email, source.key) : null;
    if (!sourceDeal || !(dealStrengthPct(sourceDeal) > socialConfig.minimumSocialValuePct / 100 + Number.EPSILON)) return { ok: false, status: 409, error: `This deal does not have confirmed value over ${socialConfig.minimumSocialValuePct}%; it cannot be posted to social.` };
  }
  if (!candidate) return { ok: false, status: 409, error: 'This post was already handled.' };
  let videoInput:{videoUrl:string;videoBytes:number}|undefined;
  if(candidate.videoFileId){try{const {videoPublishingFile}=await import('@/lib/video/delivery');const video=await videoPublishingFile(job.organizationId,job.companyId,candidate.videoFileId);videoInput={videoUrl:video.url,videoBytes:video.size};}catch(error){return {ok:false,status:409,error:error instanceof Error?error.message:'Video unavailable.'};}}
  const dealProblem = await deliveryDealProblem(candidate, socialConfig);
  if (dealProblem) return { ok: false, status: 409, error: dealProblem };
  // Finish read-only preparation before claiming or making an external change.
  const item = await retryDatabaseRead('publishing.item', () => PublishItem.findById(candidate.itemId).select('facts title key').lean<{ key?: string; title?: string; facts?: { title?: string; description?: string } }>().exec());
  const adminFacts = candidate.platform === 'admin' && socialConfig?.source.type === 'mailbox' && item?.key
    ? await retryDatabaseRead('publishing.source-facts', () => factsFor(job, socialConfig, { key: item.key!, title: item.title ?? '', url: candidate.link ?? null, date: null }, deps))
    : null;
  const persona = candidate.platform === 'admin' ? await retryDatabaseRead('publishing.voice', () => approvedPersona(job)) : '';
  const preparedDeps = candidate.platform === 'admin' && deps.adminSession === undefined
    ? { ...deps, adminSession: await retryDatabaseRead('publishing.admin-session', () => adminSessionFor(job.organizationId, String(job.companyId))) }
    : deps;
  const delivery = await PublishDelivery.findOneAndUpdate({ ...filter, status: 'ready', platform: { $nin: MANUAL_ONLY } }, { $set: { status: 'publishing' } }, { new: true }).lean<{ _id: Types.ObjectId; platform: PublishPlatform; body: string; link?: string; assets?: { kind: string; url: string }[]; itemId: Types.ObjectId; values?: Record<string, string | boolean>; valuesReviewed?: boolean }>();
  if (!delivery) return { ok: false, status: 409, error: 'This post cannot be posted automatically, or it was already handled.' };
  let outcome: PostOutcome & { screenshot?: string | null; warning?: string };
  if (delivery.platform === 'admin') {
    const config = socialConfig;
    const facts: ItemFacts = adminFacts ?? { title: item?.facts?.title ?? item?.title ?? '', description: item?.facts?.description ?? '', text: '', image: null, images: [], video: null, extra: [], link: delivery.link ?? null };
    outcome = config
      ? await postToAdmin(job, config, delivery.values ?? {}, facts, { companyName: '', persona, subreddit: null }, deps.write ?? engineWriter(job), preparedDeps, delivery.valuesReviewed)
      : { ok: false, error: new PublishError('rejected', 'This job’s settings are missing.') };
  } else {
    outcome = await postTo(job, delivery.platform, { ...postInput(delivery, item?.facts ?? {}, Boolean(socialConfig?.image || socialConfig?.taggedPosts)), ...videoInput,taggedPost: Boolean(socialConfig?.taggedPosts) }, deps);
  }
  const shot = outcome.screenshot ? { screenshot: outcome.screenshot } : {};
  if (outcome.ok) {
    await PublishDelivery.updateOne({ _id: delivery._id }, { $unset: { heldFor: '', holdUntil: '' } });
    await PublishDelivery.updateOne({ _id: delivery._id }, { $set: { status: 'posted', postedUrl: outcome.url, postedAt: new Date(), postedByUserId: new Types.ObjectId(userId), ...shot, ...(outcome.warning ? { error: outcome.warning } : {}) }, ...(outcome.warning ? {} : { $unset: { error: '' } }) });
    if (videoInput) await (await import('@/lib/video/delivery')).finishVideoPublication(job._id,job.organizationId);
    return { ok: true };
  }
  await PublishDelivery.updateOne({ _id: delivery._id }, { $set: { status: outcome.error.uncertain ? 'uncertain' : videoInput?'failed':'ready', error: `${outcome.error.uncertain ? 'Check the destination before taking action. ' : videoInput?'Check the platform before retrying; this video may have been received. ':''}Could not ${delivery.platform === 'admin' ? 'add it' : 'post'} automatically: ${outcome.error.message}`.slice(0, 1000), ...shot } });
  return { ok: false, status: 409, error: outcome.error.message };
}

/**
 * A post left "publishing" by a worker that stopped mid-call may or may not be live. It goes back to the
 * ready cards with a warning to check the platform first, instead of being retried (which could double-post).
 */
export async function recoverStuckDeliveries(now = new Date()): Promise<number> {
  const result = await PublishDelivery.updateMany(
    { status: 'publishing', updatedAt: { $lt: new Date(now.getTime() - 15 * 60_000) } },
    { $set: { status: 'uncertain', error: 'Delivery confirmation is missing. Check the destination and mark it posted if present.' } },
  );
  return result.modifiedCount;

}

// ---------- Views ----------

export interface DeliveryView {
  promoProject?:{companyId:string;projectId:string};
  videoDownload?:string;
  id: string;
  platform: PublishPlatform;
  status: 'ready' | 'publishing' | 'uncertain' | 'posted' | 'failed' | 'skipped';
  itemTitle: string;
  title: string | null;
  body: string;
  link: string | null;
  assets: { kind: 'image' | 'video'; url: string }[];
  postedUrl: string | null;
  postedAt: string | null;
  error: string | null;
  /** Nucleas is rewriting this draft right now. */
  rewriting?: true;
  /** Why the last rewrite left the saved draft as it was. */
  rewriteError?: string;
  createdAt: string;
  /** Facts from other sites this post was written with. */
  researched?: ResearchedFact[];
  /** Waiting for the Reddit card, and until when. */
  heldFor?: 'reddit';
  holdUntil?: string;
  /** A Reddit card: the posts waiting for it, shown and edited on the same card. */
  following?: DeliveryView[];
  /** Admin records: each field as the form shows it, and the filled form (or the page after saving) as a JPEG. */
  fields: { label: string; value: string }[] | null;
  editableFields?: { key: string; label: string; type: string; required: boolean; options?: { value: string; label: string }[]; value: string | boolean }[];
  screenshot: string | null;
}

type DeliveryLean = { videoFileId?:Types.ObjectId; organizationId: Types.ObjectId; companyId: Types.ObjectId; heldFor?: 'reddit'; holdUntil?: Date; researched?: ResearchedFact[]; _id: Types.ObjectId; itemId: Types.ObjectId; platform: string; status: DeliveryView['status']; title?: string; body: string; link?: string; assets?: { kind: 'image' | 'video'; url: string }[]; postedUrl?: string; postedAt?: Date; error?: string; rewrite?: { startedAt?: Date; error?: string } | null; createdAt: Date; values?: Record<string, string | boolean>; screenshot?: string };

export interface PublishingView {
  image?: PublishingConfig['image'];
  redditDealNotice?: string;
  adminFieldRules?: PublishingConfig['adminFieldRules'];
  channels: PublishChannel[];
  minimumSocialValuePct?: number;
  notifyUserIds: string[];
  examples: Partial<Record<PublishPlatform, { url: string | null; text: string }>>;
  source: PublishingConfig['source'];
  /** Why a channel was switched to manual, to show next to it. */
  notes: Partial<Record<PublishPlatform, string>>;
  /** Admin jobs: the form being filled. */
  admin: { formUrl: string; listUrl: string | null; fields: { label: string; required: boolean }[] } | null;
  ready: DeliveryView[];
  recent: DeliveryView[];
  postedThisWeek: number;
}

export async function publishingView(job: { _id: Types.ObjectId; publishing?: unknown }, focusId?:string): Promise<PublishingView | null> {
  const config = readConfig(job);
  if (!config) return null;
  const [ready, recent, postedThisWeek] = await Promise.all([
    PublishDelivery.find({ jobId: job._id, dismissedAt: { $exists: false }, $or:[{status:{$in:['ready','publishing','uncertain']}},{status:'failed',videoFileId:{$exists:true}}] }).select('+screenshot').sort({ createdAt: -1 }).limit(30).lean<DeliveryLean[]>(),
    PublishDelivery.find({ jobId: job._id, dismissedAt: { $exists: false }, status: { $in: ['posted', 'skipped', 'failed'] } }).sort({ updatedAt: -1 }).limit(10).lean<DeliveryLean[]>(),
    PublishDelivery.countDocuments({ jobId: job._id, status: 'posted', postedAt: { $gte: new Date(Date.now() - 7 * 86_400_000) } }),
  ]);
  // A notification can point to an outstanding post beyond the normal history window.
  // Keep the job scope and all publishing policy checks when bringing it into view.
  if(focusId&&Types.ObjectId.isValid(focusId)&&!ready.some(d=>String(d._id)===focusId)){
    const focus=await PublishDelivery.findOne({_id:new Types.ObjectId(focusId),jobId:job._id,dismissedAt:{$exists:false}}).select('+screenshot').lean<DeliveryLean>();
    if(focus) {
      if(['posted','skipped'].includes(focus.status)) { if(!recent.some(d=>String(d._id)===focusId)) recent.unshift(focus); }
      else ready.unshift(focus);
    }
  }
  const items = new Map(
    (await PublishItem.find({ _id: { $in: [...ready, ...recent].map((d) => d.itemId) } }).select('title').lean<{ _id: Types.ObjectId; title?: string }[]>()).map((i) => [String(i._id), i.title ?? ''])
  );
  const view = (d: DeliveryLean): DeliveryView => ({
    id: String(d._id),
    platform: d.platform as PublishPlatform,
    status: d.status,
    itemTitle: items.get(String(d.itemId)) ?? '',
    title: d.title ?? null,
    body: d.body,
    link: d.link ?? null,
    assets: d.assets ?? [],
    ...(config.source.type==='site' && config.source.publishedGames && d.link ? {promoProject:{companyId:String(d.companyId),projectId:launchProjectId(String(job._id),d.link)}} : {}),
    ...(d.videoFileId?{videoDownload:`/api/os/video-projects?companyId=${d.companyId}&fileId=${d.videoFileId}&download=1`}:{}),
    postedUrl: d.postedUrl ?? null,
    postedAt: d.postedAt?.toISOString() ?? null,
    error: d.error ?? null,
    ...rewriteState(d.rewrite),
    createdAt: d.createdAt.toISOString(),
    ...(d.researched?.length ? { researched: d.researched } : {}),
    ...(d.heldFor ? { heldFor: d.heldFor, ...(d.holdUntil ? { holdUntil: d.holdUntil.toISOString() } : {}) } : {}),
    fields: d.platform === 'admin' && config.admin ? valueLines(config.admin.fields, d.values ?? {}) : null,
    ...(d.platform === 'admin' && config.admin ? { editableFields: config.admin.fields.filter(field => field.type !== 'file' && !/\bcasino\b/i.test(`${field.key.replaceAll('_', ' ')} ${field.label}`) && !/^slug$/i.test(field.key) && !/^slug$/i.test(field.label.trim())).map(field => ({ key: field.key, label: /^(notes|description)$/i.test(field.label.trim()) ? `Body / ${field.label.toLowerCase()}` : field.label || field.key, type: field.type, required: field.required, options: field.options, value: d.values?.[field.key] ?? (field.type === 'checkbox' ? false : '') })) } : {}),
    screenshot: d.screenshot ?? null,
  });
  const raw = (job.publishing ?? {}) as { notes?: Record<string, string> };
  let redditSelected = false;
  let heldReddit = 0;
  let redditHistory: Awaited<ReturnType<typeof redditDealHistory>> | undefined;
  const visibleReady: DeliveryLean[] = [];
  for (const delivery of ready) {
    // Posts waiting for the Reddit card are handled through it, so they are not a second thing to do.
    if (delivery.heldFor === 'reddit' && delivery.status === 'ready') continue;
    if (delivery.platform === 'reddit' && config.redditDealPolicy && delivery.status === 'ready') {
      // The card is already loaded in full; only the deal history is read, once for all of them.
      if (!redditHistory) redditHistory = await redditDealHistory(delivery);
      if (redditSelected || await redditDealBlock(delivery, config.redditDealPolicy.timezone, new Date(), undefined, redditHistory)) { heldReddit += 1; continue; }
      redditSelected = true;
    }
    visibleReady.push(delivery);
  }
  return {
    ...(config.redditDealPolicy ? { redditDealNotice: `Reddit casino deals: one per day (${config.redditDealPolicy.timezone}); a casino cannot repeat within three deal posts.${heldReddit ? ` ${heldReddit} queued for a later eligible slot.` : ''}` } : {}),
    image: config.image,
    channels: config.channels,
    adminFieldRules: config.adminFieldRules,
    minimumSocialValuePct: config.minimumSocialValuePct,
    notifyUserIds: config.notifyUserIds,
    examples: Object.fromEntries(Object.entries(config.examples).map(([k, v]) => [k, { url: v.url ?? null, text: v.text }])),
    source: config.source,
    notes: raw.notes ?? {},
    admin: config.admin ? { formUrl: config.admin.formUrl, listUrl: config.admin.listUrl, fields: config.admin.fields.map((f) => ({ label: f.label || f.key, required: f.required })) } : null,
    ready: visibleReady.map((delivery) => {
      const shown = view(delivery);
      if (delivery.platform !== 'reddit') return shown;
      const following = ready.filter((other) => other.heldFor === 'reddit' && other.status === 'ready' && String(other.itemId) === String(delivery.itemId)).map(view);
      return following.length ? { ...shown, following } : shown;
    }),
    recent: recent.map(view),
    postedThisWeek,
  };
}

/** Explicitly queue one previously collected email for admin review; never submits the form. */
export async function queueExistingAdminItem(viewer: CompanyViewer, itemId: string, deps: PublishDeps = {}): Promise<{ jobId: string; status: string }> {
  if (!Types.ObjectId.isValid(itemId)) throw new Error('Email not found.');
  const item = await WatchItem.findOne({ _id: new Types.ObjectId(itemId), organizationId: viewer.organizationId, flagged: true }).lean();
  if (!item) throw new Error('Flagged email not found.');
  const jobs = await Job.find({ organizationId: viewer.organizationId, 'publishing.source.watchId': String(item.watchId), 'publishing.admin': { $exists: true }, status: { $in: ['ready', 'active'] } }).lean();
  if (jobs.length !== 1) throw new Error(jobs.length ? 'Several admin jobs watch this inbox. Pause duplicates first.' : 'Create and activate one admin job for this inbox in Marketing first.');
  const job = jobs[0];
  const config = readConfig(job);
  if (!config?.admin) throw new Error('Admin form settings are missing.');
  const profile = await getCompanyProfile(viewer, String(job.companyId));
  if (!profile) throw new Error('Company not accessible.');
  let first: { jobId: string; status: string } | null = null;
  for (const offer of emailOffers(item as unknown as EmailOffers)) {
    const queued = await queueAdminOffer(job, config, profile.name, item, offer, deps);
    first ??= queued;
  }
  return first ?? { jobId: String(job._id), status: 'ready' };
}

async function queueAdminOffer(job: JobLike, config: PublishingConfig, companyName: string, item: { subject?: string | null; fromEmail?: string | null; sentAt?: Date | null; link?: string | null }, offer: { key: string; deal: DealMetrics | null }, deps: PublishDeps): Promise<{ jobId: string; status: string }> {
  if (!config.admin) throw new Error('Admin form settings are missing.');
  const stored = await PublishItem.findOneAndUpdate({ jobId: job._id, key: offer.key }, { $setOnInsert: { organizationId: job.organizationId, companyId: job.companyId, jobId: job._id, key: offer.key, title: item.subject, status: 'processed' } }, { upsert: true, new: true });
  const dedupe = dedupeKeyFor(item.fromEmail ?? undefined, offer.deal ?? undefined);
  if (dedupe) {
    const matching = await PublishItem.find({ jobId: job._id, organizationId: job.organizationId, dedupeKey: dedupe, _id: { $ne: stored._id }, createdAt: { $gte: new Date(Date.now() - DEDUPE_DAYS * 86_400_000) } }).select('_id').lean();
    const prior = await PublishDelivery.findOne({ itemId: { $in: matching.map((m) => m._id) }, platform: 'admin', status: { $in: ['ready', 'publishing', 'posted'] } }).lean();
    if (prior) return { jobId: String(job._id), status: prior.status };
    await PublishItem.updateOne({ _id: stored._id }, { $set: { dedupeKey: dedupe } });
  }
  const existing = await PublishDelivery.findOne({ itemId: stored._id, platform: 'admin' }).lean();
  if (existing) return { jobId: String(job._id), status: existing.status };
  const facts = await factsFor(job, config, { key: offer.key, title: item.subject ?? '', date: item.sentAt ?? null, url: item.link ?? null }, deps);
  const prepared = await prepareAdmin(config.admin, config, facts, { companyName, persona: await approvedPersona(job), subreddit: null, strategy: await upstreamContext(job.organizationId, job.companyId).catch(() => '') }, deps.write ?? engineWriter(job));
  if (!prepared.values || !Object.keys(prepared.values).length) throw new Error(prepared.problem ?? 'No form values could be prepared. Please retry.');
  await PublishItem.updateOne({ _id: stored._id }, { $set: { status: 'processed', facts: { title: facts.title, description: facts.description }, title: facts.title } });
  await PublishDelivery.updateOne({ itemId: stored._id, platform: 'admin' }, { $setOnInsert: { organizationId: job.organizationId, companyId: job.companyId, jobId: job._id, itemId: stored._id, platform: 'admin', mode: 'manual', status: 'ready', body: prepared.draft.body, values: prepared.values ?? {}, ...(facts.link ? { link: facts.link } : {}), ...(prepared.problem ? { error: prepared.problem } : {}) } }, { upsert: true });
  return { jobId: String(job._id), status: 'ready' };
}

/** Longer than a rewrite can run on the server (maxDuration is 800 seconds), so an older one has died. */
const REWRITE_LIMIT_MS = 15 * 60_000;
const REWRITE_DIED = 'The rewrite stopped before it finished. Your saved draft is unchanged. Try again.';

function rewriteState(rewrite?: { startedAt?: Date; error?: string } | null): Pick<DeliveryView, 'rewriting' | 'rewriteError'> {
  if (rewrite?.startedAt) return Date.now() - rewrite.startedAt.getTime() < REWRITE_LIMIT_MS ? { rewriting: true } : { rewriteError: REWRITE_DIED };
  return rewrite?.error ? { rewriteError: rewrite.error } : {};
}

/**
 * Claims a draft for rewriting and returns the work to run after the response. A rewrite takes several
 * model calls, longer than the network in front of the app keeps a request open (it answers 524), so the
 * card reads the outcome from the saved draft instead of from this request.
 */
export async function startLaunchRewrite(job: JobLike, deliveryId: string, deps: PublishDeps = {}): Promise<{ ok: true; finish: () => Promise<void> } | Extract<DeliveryResult, { ok: false }>> {
  const filter = deliveryFilter(job, deliveryId);
  if (!filter) return { ok: false, status: 404, error: 'Draft not found.' };
  const startedAt = new Date();
  const claimed = await PublishDelivery.updateOne(
    { ...filter, status: 'ready', $or: [{ 'rewrite.startedAt': { $exists: false } }, { 'rewrite.startedAt': { $lt: new Date(startedAt.getTime() - REWRITE_LIMIT_MS) } }] },
    { $set: { rewrite: { startedAt } } });
  if (!claimed.matchedCount) return { ok: false, status: 409, error: 'This draft is already being rewritten, or is no longer waiting for review.' };
  return { ok: true, finish: async () => {
    const result = await rebuildLaunchDraft(job, deliveryId, deps).catch((error): DeliveryResult => {
      console.error(`[publishing] job ${job._id} rewrite of ${deliveryId} failed`, error);
      return { ok: false, status: 409, error: 'The rewrite hit a problem and stopped. Your saved draft is unchanged. Try again.' };
    });
    await PublishDelivery.updateOne({ ...filter, 'rewrite.startedAt': startedAt },
      result.ok ? { $unset: { rewrite: '' } } : { $set: { rewrite: { error: result.error.slice(0, 2000) } } });
  } };
}

/** Rebuild one saved launch draft. Never publish or replace a concurrent edit. */
export async function rebuildLaunchDraft(job: JobLike, deliveryId: string, deps: PublishDeps = {}): Promise<DeliveryResult> {
  const filter = deliveryFilter(job, deliveryId);
  const config = readConfig(job);
  if (!filter || config?.source.type !== 'site' || !config.source.publishedGames) {
    return { ok: false, status: 400, error: 'Select a saved game launch draft.' };
  }
  const delivery = await PublishDelivery.findOne({ ...filter, status: 'ready' }).lean();
  const channel = config.channels.find(c => c.platform === delivery?.platform && c.platform !== 'admin');
  if (!delivery || !channel) return { ok: false, status: 409, error: 'This draft is no longer waiting for review.' };
  const item = await PublishItem.findOne({ _id: delivery.itemId, jobId: job._id, organizationId: job.organizationId }).lean();
  if (!item?.url || !/^https:\/\/(?:www\.)?playbound\.club\/games\/[\w-]+$/i.test(item.url) || !item.title) {
    return { ok: false, status: 400, error: 'The saved game address is missing or invalid.' };
  }
  const viewer = await loadCompanyViewer(String(job.createdByUserId));
  const profile = viewer && await getCompanyProfile(viewer, String(job.companyId));
  if (!profile || !/^(?:https?:\/\/)?(?:www\.)?playbound\.club\/?$/i.test(profile.domain ?? '')) {
    return { ok: false, status: 404, error: 'The PlayBound property is unavailable.' };
  }
  const persona = await approvedPersona(job);
  if (!persona) return { ok: false, status: 409, error: 'Approve the brand voice before rebuilding the draft.' };
  const facts = await factsFor(job, config, { key: item.key, title: item.title, url: item.url, date: null,
    publishedGame: { description: item.facts?.description ?? '', text: item.facts?.text ?? '' } }, deps);
  const failures: string[] = [];
  const drafts = await draftAll(job, { ...config, channels: [channel] }, facts, {
    previousDraft: { title: delivery.title ?? null, body: delivery.body },
    companyName: profile.name, persona, subreddit: profile.subreddit ?? null, failures,
    strategy: await upstreamContext(job.organizationId, job.companyId).catch(() => ''),
  }, deps.write ?? engineWriter(job, failures, true), deps);
  const prepared = drafts.get(channel.platform);
  if (!prepared?.written) return { ok: false, status: 409, error: 'Your saved draft is unchanged. The replacement did not pass review. ' + (prepared?.problem ?? 'No replacement was available.') };
  const saved = await PublishDelivery.updateOne({ ...filter, status: 'ready', updatedAt: delivery.updatedAt }, {
    $set: { body: prepared.draft.body, ...(prepared.draft.title ? { title: prepared.draft.title } : {}), researched: prepared.researched ?? [] },
    $unset: { error: '' },
  });
  return saved.matchedCount ? { ok: true } : { ok: false, status: 409, error: 'The draft changed during review. Your newer version was kept.' };
}

/**
 * "Fill it in again": rereads the item's facts and fills an admin card's form values with a fresh model
 * call. Only for cards still waiting for a person; never submits the form. When it fails again the card
 * says why (which model, what went wrong).
 */
export async function refillAdminDelivery(job: JobLike, deliveryId: string, deps: PublishDeps = {}): Promise<DeliveryResult> {
  const filter = deliveryFilter(job, deliveryId);
  if (!filter) return { ok: false, status: 404, error: 'Card not found.' };
  const delivery = await PublishDelivery.findOne({ ...filter, status: 'ready' }).lean();
  if (!delivery || delivery.platform !== 'admin') return { ok: false, status: 409, error: 'This admin card was already handled or is unavailable.' };
  const currentJob = await Job.findOne({ _id: job._id, organizationId: job.organizationId }).lean<JobLike>();
  const config = currentJob ? readConfig(currentJob) : null;
  if (!currentJob || !config?.admin) return { ok: false, status: 400, error: 'This job’s admin form settings are missing. Set the job up again.' };
  const item = await PublishItem.findOne({ _id: delivery.itemId, organizationId: job.organizationId }).lean<{ key: string; url?: string; title?: string; createdAt?: Date }>();
  if (!item) return { ok: false, status: 404, error: 'The email or page this card came from is no longer available.' };
  const viewer = await loadCompanyViewer(String(currentJob.createdByUserId));
  const profile = viewer ? await getCompanyProfile(viewer, String(currentJob.companyId)) : null;
  if (!profile) return { ok: false, status: 404, error: 'The company is no longer accessible.' };
  const facts = await factsFor(currentJob, config, { key: item.key, url: item.url ?? null, title: item.title ?? delivery.title ?? '', date: item.createdAt ?? null }, deps);
  const failures: string[] = [];
  const prepared = await prepareAdmin(config.admin, config, facts, { companyName: profile.name, persona: await approvedPersona(currentJob), subreddit: null, strategy: await upstreamContext(currentJob.organizationId, currentJob.companyId).catch(() => '') }, deps.write ?? engineWriter(currentJob, failures, true), failures);
  const filled = Boolean(prepared.values && Object.keys(prepared.values).length);
  console.info(`[publishing] job ${job._id} refilled admin card ${deliveryId}: ${filled ? `${Object.keys(prepared.values!).length} values` : 'no values'}${prepared.problem ? ` (${prepared.problem})` : ''}`);
  const done = await PublishDelivery.updateOne(
    { ...filter, status: 'ready' },
    {
      $set: { body: prepared.draft.body, ...(filled ? { values: prepared.values } : {}), ...(prepared.problem ? { error: prepared.problem } : {}) },
      $unset: { screenshot: '', ...(prepared.problem ? {} : { error: '' }) },
    }
  );
  if (!done.matchedCount) return { ok: false, status: 409, error: 'This admin card was handled while it was being filled.' };
  return filled ? { ok: true } : { ok: false, status: 409, error: prepared.problem ?? 'Nucleas still could not fill in the values.' };
}
