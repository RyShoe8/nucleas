import mongoose, { Schema, Types, type InferSchemaType, type Model } from 'mongoose';
import { listAvailableModels, type AvailableModel } from './catalog';
import type { ModelStrength } from '@/lib/ai/rolePipeline/providerCatalog';
import { localModelPowerScore } from '@/lib/ai/rolePipeline/modelMeta';

/**
 * The one model-selection system. Every AI job asks for a need at a cost level; the engine picks
 * the best available model automatically. Admins may choose a model per task and level; Auto returns it to this pick.
 *
 * Each level has a price ceiling (blended $ per 1M tokens, editable by admins). The paid pick is the
 * model with the best benchmark score for the task that costs no more than the ceiling:
 *   low    — plans and reviews under the low ceiling; Rogly does the work; never pays to retry
 *   medium — plans and reviews under the medium ceiling; Rogly does the work, retrying on that model
 *   high   — plans, reviews and does the work under the high ceiling (none by default)
 * Rogly always uses its strongest model for the job.
 */

/** free: Rogly models only, never a paid call or paid retry. The others allow paid models up to their price ceiling. */
export const COST_LEVELS = ['free', 'low', 'medium', 'high'] as const;
export type CostLevel = (typeof COST_LEVELS)[number];
/** Levels that allow paid models, and so have a price ceiling. */
export type PaidCostLevel = Exclude<CostLevel, 'free'>;
export const PAID_COST_LEVELS: readonly PaidCostLevel[] = ['low', 'medium', 'high'];

export const NEEDS = ['plan', 'review', 'write', 'research', 'code', 'vision', 'utility'] as const;
export type Need = (typeof NEEDS)[number];

export const NEED_LABELS: Record<Need, { label: string; description: string }> = {
  plan: { label: 'Plan', description: 'Reads the request and a compact summary; decides what to fetch and how to answer. Small call, no tools.' },
  review: { label: 'Review', description: 'Checks work before the user sees it.' },
  write: { label: 'Write', description: 'Turns fetched data and research into the answer or draft. Carries the large inputs.' },
  research: { label: 'Research', description: 'Multi-step web research with tools.' },
  code: { label: 'Code', description: 'Explores repositories, edits code and runs checks.' },
  vision: { label: 'Vision', description: 'Understands screenshots and images.' },
  utility: { label: 'Utilities', description: 'Summaries, estimates, voice/palette intent.' },
};

import { allowanceRemaining, openAiPool } from '../control/openAiSharedTokens';

export interface ModelChoice {
  sharedAllowance?: true;
  profileId: string;
  model: string;
  free: boolean;
  label: string;
}

export interface Selection {
  sharedChoice?: ModelChoice;
  need: Need;
  level: CostLevel;
  primary: ModelChoice | null;
  /** Used when the primary (free) model fails; only ever set when the level allows paying for a retry. */
  fallback: ModelChoice | null;
  /**
   * The next best paid models for this task, strongest first, for when a paid model is out of credits
   * or does not respond. Never used to start paying: only after a paid model was already the one that failed.
   */
  backups?: ModelChoice[];
  source: 'pinned' | 'auto' | 'none';
}

// ---------- Pure selection rules ----------

function choice(m: AvailableModel | undefined): ModelChoice | null {
  return m ? { profileId: m.profileId, model: m.model, free: m.free, label: m.profileLabel } : null;
}

function withStrength(models: AvailableModel[], ...strengths: ModelStrength[]): AvailableModel[] {
  for (const s of strengths) {
    const hit = models.filter((m) => m.strengths.includes(s));
    if (hit.length) return hit;
  }
  return [];
}

/** The benchmark score that matters for a need: the coding index for code, the intelligence index otherwise. */
export function benchmarkScore(m: AvailableModel, need: Need): number | null {
  if (!m.benchmark) return null;
  return need === 'code' ? (m.benchmark.coding ?? m.benchmark.intelligence) : m.benchmark.intelligence;
}

/** Content tests have their own scale. A completed human review takes precedence, never a model self-rating. */
export function measuredContentScore(m: AvailableModel, need: Need): number | null {
  const score = m.contentScores?.find(s => s.need === need && s.cases >= 3 && Number.isFinite(s.score) && s.score >= 0 && s.score <= 1 && Date.parse(s.reviewedAt) >= Date.now() - 90 * 86_400_000 && Date.parse(s.reviewedAt) <= Date.now());
  return score?.score ?? null;
}

/**
 * Paid models strongest first for the task: benchmark score, then price (the only signal when no
 * benchmark key is configured), then flagship, then id.
 */
function rankByPower(models: AvailableModel[], need: Need): AvailableModel[] {
  return [...models].sort(
    (a, b) =>
      (measuredContentScore(b, need) ?? -1) - (measuredContentScore(a, need) ?? -1) ||
      (benchmarkScore(b, need) ?? -1) - (benchmarkScore(a, need) ?? -1) ||
      (b.blendedPricePer1M ?? 0) - (a.blendedPricePer1M ?? 0) ||
      Number(b.flagship) - Number(a.flagship) ||
      a.model.localeCompare(b.model)
  );
}

/** Max blended $ per 1M tokens a level may spend on a paid model; null = no ceiling. */
export type PriceCeilings = Record<PaidCostLevel, number | null>;
export const DEFAULT_PRICE_CEILINGS: PriceCeilings = { low: 1.5, medium: 5, high: null };

/**
 * The strongest model the level can afford. When nothing fits under the ceiling, the cheapest
 * capable model (so a level never fails just because prices moved).
 */
function bestUnder(pool: AvailableModel[], need: Need, ceiling: number | null): AvailableModel | undefined {
  const affordable = pool.filter((m) => ceiling === null || (m.blendedPricePer1M ?? Infinity) <= ceiling);
  if (affordable.length) return rankByPower(affordable, need)[0];
  return [...pool].sort((a, b) => (a.blendedPricePer1M ?? Infinity) - (b.blendedPricePer1M ?? Infinity))[0];
}

/**
 * How well a free model did on Nucleas's own checks for the kind of work a need is (0–1), or null
 * when it has not been measured. Code weighs exact edits and tool use; research weighs tool use and
 * grounded answers; planning mixes all of them; utilities are mostly routing and forced JSON;
 * writing is the voice-writing test plus grounded answers. Results from before the code check existed skip it.
 */
export function checkScore(m: AvailableModel, need: Need): number | null {
  const s = m.checks?.scores;
  if (!s || m.checks?.overall === null || m.checks?.overall === undefined) return null;
  const v = (n: number | null) => n ?? 0;
  const code = s.code ?? null;
  switch (need) {
    case 'code':
      return code === null ? 0.5 * v(s.tools) + 0.25 * v(s.grounded) + 0.25 * v(s.json) : 0.4 * code + 0.35 * v(s.tools) + 0.15 * v(s.grounded) + 0.1 * v(s.json);
    case 'research':
      return 0.5 * v(s.tools) + 0.4 * v(s.grounded) + 0.1 * v(s.json);
    case 'plan':
    case 'review':
      return code === null
        ? 0.3 * v(s.routing) + 0.3 * v(s.grounded) + 0.2 * v(s.tools) + 0.2 * v(s.json)
        : 0.25 * v(s.routing) + 0.25 * v(s.grounded) + 0.2 * v(s.tools) + 0.15 * v(s.json) + 0.15 * code;
    case 'utility':
      return 0.5 * v(s.routing) + 0.3 * v(s.json) + 0.2 * v(s.grounded);
    case 'write': {
      // Writing is judged mainly on the writing test (voice match, natural, facts kept). Models measured
      // before that test existed fall back to grounded answers so they are not penalised for being old.
      const writing = s.writing ?? null;
      return writing === null ? 0.7 * v(s.grounded) + 0.3 * v(s.json) : 0.6 * writing + 0.3 * v(s.grounded) + 0.1 * v(s.json);
    }
    default:
      return null;
  }
}

/** Measured models that passed come first, then unmeasured ones, then measured ones that did poorly. */
const PASSING_CHECK = 0.5;

/**
 * Rogly pick for a need. Free models have no cost, so the rule is purely quality: the best score on
 * Nucleas's own checks when the models have been measured, otherwise the most advanced model by its
 * name (localModelPowerScore: newer generation > size > reasoning). New Rogly models are picked up
 * automatically and measured the next time checks run.
 */
function freeFor(models: AvailableModel[], need: Need): AvailableModel | undefined {
  // A failed check is newer availability evidence than the last completed score. Keep the old
  // scores visible in Admin for diagnosis, but do not route live work to that model until a later
  // check succeeds. Without this guard, a strong stale score can keep winning after a 504.
  const free = models.filter((m) => m.free && m.autoEligible && m.checks?.status !== 'failed' && (measuredContentScore(m, need) ?? 1) >= 0.7);
  const tier = (m: AvailableModel) => {
    const score = checkScore(m, need);
    return score === null ? 1 : score >= PASSING_CHECK ? 0 : 2;
  };
  const strongest = (pool: AvailableModel[]) =>
    [...pool].sort(
      (a, b) =>
        (measuredContentScore(b, need) ?? -1) - (measuredContentScore(a, need) ?? -1) ||
        tier(a) - tier(b) ||
        (checkScore(b, need) ?? 0) - (checkScore(a, need) ?? 0) ||
        // Equal scores: the faster model (measured average reply time).
        (a.checks?.avgLatencyMs ?? 1e9) - (b.checks?.avgLatencyMs ?? 1e9) ||
        localModelPowerScore(b.model) - localModelPowerScore(a.model) ||
        (b.contextTokens ?? 0) - (a.contextTokens ?? 0)
    )[0];
  // Tool-driven work skips models whose host was measured to refuse tool calls.
  const toolCapable = (pool: AvailableModel[]) => pool.filter((m) => m.checks?.supports.tools !== false);
  if (need === 'code') return strongest(toolCapable(withStrength(free, 'coding'))) ?? strongest(toolCapable(free)) ?? strongest(free);
  // Research is tool use and grounded answers, not code: every tool-capable text model competes on its
  // research check score (a coder tag must not shut out a model that measures better).
  if (need === 'research') {
    const textOnly = free.filter((m) => !m.strengths.includes('vision'));
    return strongest(toolCapable(textOnly)) ?? strongest(toolCapable(free)) ?? strongest(free);
  }
  if (need === 'vision') return strongest(withStrength(free, 'vision'));
  // Keep multimodal specialists available for vision. For ordinary text work prefer a text model
  // when one exists; an excellent vision benchmark should not make the VL deployment the planner.
  const text = free.filter((m) => !m.strengths.includes('vision'));
  return strongest(withStrength(text, 'chat', 'reasoning')) ?? strongest(text) ?? strongest(withStrength(free, 'chat', 'reasoning')) ?? strongest(free);
}

/**
 * Paid models that can do the task. Every model with a benchmark score for it takes part; models
 * without one are used only when nothing is scored (no benchmark key yet), matched by strength tags.
 */
function paidFor(models: AvailableModel[], need: Need): AvailableModel[] {
  const paid = models.filter((m) => !m.free && m.autoEligible && m.blendedPricePer1M !== null && (measuredContentScore(m, need) ?? 1) >= 0.7);
  if (need === 'vision') {
    const vision = withStrength(paid, 'vision');
    const scored = vision.filter((m) => benchmarkScore(m, need) !== null);
    return scored.length ? scored : vision;
  }
  const scored = paid.filter((m) => benchmarkScore(m, need) !== null || measuredContentScore(m, need) !== null);
  if (scored.length) return scored;
  switch (need) {
    case 'plan':
    case 'review':
    case 'research':
      return withStrength(paid, 'reasoning', 'coding', 'chat');
    case 'code':
      return withStrength(paid, 'coding', 'reasoning');
    default:
      return withStrength(paid, 'chat', 'reasoning');
  }
}

export const MAX_BACKUPS = 3;

/**
 * Paid stand-ins for a task at a level: the strongest remaining models priced within the level's
 * ceiling per 1M tokens. A stand-in never costs more per token than the level allows: when nothing
 * else fits under the ceiling there is no stand-in, and the call fails rather than overspend.
 */
export function backupsFrom(models: AvailableModel[], need: Need, level: CostLevel, ceilings: PriceCeilings = DEFAULT_PRICE_CEILINGS, taken: (ModelChoice | null)[] = []): ModelChoice[] {
  if (level === 'free') return [];
  const used = new Set(taken.filter((c): c is ModelChoice => c !== null).map((c) => `${c.profileId}:${c.model}`));
  const ceiling = ceilings[level];
  const profiles = new Map<string, AvailableModel[]>();
  for (const model of models) {
    if (used.has(`${model.profileId}:${model.model}`) || model.blendedPricePer1M === null ||
      (ceiling !== null && model.blendedPricePer1M > ceiling)) continue;
    const pool = profiles.get(model.profileId) ?? [];
    pool.push(model);
    profiles.set(model.profileId, pool);
  }
  // A benchmark at one account must not mask capable alternatives on another account.
  const affordable = rankByPower([...profiles.values()].flatMap(pool => paidFor(pool, need)), need);
  // Reserve a route to every eligible billing credential, rather than letting several
  // models on one empty account occupy all fallback slots.
  const represented = new Set<string>();
  const accounts = affordable.filter(m => { if (represented.has(m.profileId)) return false; represented.add(m.profileId); return true; });
  const extraModels = affordable.filter(m => !accounts.includes(m)).slice(0, MAX_BACKUPS);
  return [...accounts, ...extraModels].map(m => choice(m)!);
}

export function selectFrom(models: AvailableModel[], need: Need, level: CostLevel, ceilings: PriceCeilings = DEFAULT_PRICE_CEILINGS): Omit<Selection, 'source'> {
  const picked = pickFrom(models, need, level, ceilings);
  return { ...picked, backups: backupsFrom(models, need, level, ceilings, [picked.primary, picked.fallback]) };
}

/** Substantial synthesis uses writing evidence and the selected level's paid allowance. Free stays free. */
export function selectEditorialFrom(models: AvailableModel[], level: CostLevel, ceilings: PriceCeilings = DEFAULT_PRICE_CEILINGS): Omit<Selection, 'source'> {
  const free = choice(freeFor(models, 'write'));
  const paid = level === 'free' ? [] : paidFor(models, 'write').filter(m => ceilings[level] === null || m.blendedPricePer1M! <= ceilings[level]!);
  const primary = choice(rankByPower(paid, 'write')[0]) ?? free;
  return { need: 'write', level, primary, fallback: primary?.free ? null : free, backups: backupsFrom(models, 'write', level, ceilings, [primary]) };
}

function pickFrom(models: AvailableModel[], need: Need, level: CostLevel, ceilings: PriceCeilings): Omit<Selection, 'source' | 'backups'> {
  const free = freeFor(models, need);
  const base = { need, level };
  // Free: Rogly for everything, no paid fallback of any kind.
  if (level === 'free') return { ...base, primary: choice(free), fallback: null };
  const paid = paidFor(models, need);
  // The strongest paid model for this task within the level's price ceiling.
  const paidPick = bestUnder(paid, need, ceilings[level]);

  switch (need) {
    case 'plan':
    case 'review':
      // No paid credential at all: fall back to the free model rather than failing.
      return { ...base, primary: choice(paidPick ?? free), fallback: null };
    case 'utility':
      // Utilities never need paid models; Rogly's strongest text model handles them at every level.
      return { ...base, primary: choice(free ?? paidPick), fallback: null };
    case 'write':
    case 'research':
    case 'code':
    case 'vision':
      // High: a paid model does the work too, the strongest within the high ceiling (none by default).
      // Low/medium: Rogly does the work; medium may retry on its paid pick when Rogly fails, low never
      // pays to retry.
      if (level === 'high') return { ...base, primary: choice(bestUnder(paid, need, ceilings.high) ?? free), fallback: null };
      return { ...base, primary: choice(free ?? paidPick), fallback: level === 'medium' && free ? choice(paidPick) : null };
  }
}


// ---------- Settings: org default level and optional per-level model choices ----------

const settingsSchema = new Schema(
  {
    organizationId: { type: String, required: true, unique: true },
    defaultCostLevel: { type: String, enum: COST_LEVELS, default: 'low' },
    /** level -> max blended $ per 1M tokens (null = none). Missing levels use the defaults. */
    priceCeilings: { type: Schema.Types.Mixed },
    /** Legacy: need -> model applied at every level. Read as per-level choices until the next save moves it. */
    pins: { type: Schema.Types.Mixed, default: {} },
    /** level -> need -> chosen model, or null once a legacy choice has been cleared for that level. */
    overrides: { type: Schema.Types.Mixed, default: {} },
    sharedProfile: String,
    sharedFrom: Date,
    updatedByUserId: { type: Schema.Types.ObjectId },
  },
  { timestamps: true }
);
type SettingsDoc = InferSchemaType<typeof settingsSchema>;
export const AiEngineSettings: Model<SettingsDoc> =
  (mongoose.models.AiEngineSettings as Model<SettingsDoc> | undefined) ?? mongoose.model<SettingsDoc>('AiEngineSettings', settingsSchema);

type Pins = Partial<Record<Need, { profileId: string; model: string }>>;

export type ModelOverride = { profileId: string; model: string };
/** A level's choice per need. null means "automatic" even if a legacy all-levels choice exists. */
export type Overrides = Partial<Record<CostLevel, Partial<Record<Need, ModelOverride | null>>>>;

/** Explicit per-level choices win; a legacy all-levels choice fills any level that has none. */
export function mergeOverrides(doc: { overrides?: Overrides; pins?: Pins } | null | undefined): Overrides {
  const out: Overrides = {};
  for (const level of COST_LEVELS) {
    const row: Partial<Record<Need, ModelOverride | null>> = {};
    for (const need of NEEDS) {
      const explicit = doc?.overrides?.[level]?.[need];
      if (explicit !== undefined) row[need] = explicit;
      else if (doc?.pins?.[need]) row[need] = doc.pins[need]!;
    }
    out[level] = row;
  }
  return out;
}

export interface EngineSettings {
  sharedProfile?: string;
  sharedFrom?: Date;
  defaultCostLevel: CostLevel;
  priceCeilings: PriceCeilings;
  overrides: Overrides;
}

export async function readEngineSettings(organizationId: string): Promise<EngineSettings> {
  const doc = await AiEngineSettings.findOne({ organizationId }).lean<{ sharedProfile?: string; sharedFrom?: Date; defaultCostLevel?: CostLevel; priceCeilings?: Partial<PriceCeilings>; pins?: Pins; overrides?: Overrides }>();
  return {
    sharedProfile: doc?.sharedProfile,
    sharedFrom: doc?.sharedFrom,
    defaultCostLevel: doc?.defaultCostLevel ?? 'low',
    priceCeilings: { ...DEFAULT_PRICE_CEILINGS, ...(doc?.priceCeilings ?? {}) },
    overrides: mergeOverrides(doc),
  };
}

/** A ceiling is a positive dollar amount, or null for none. */
export function isPriceCeiling(value: unknown): value is number | null {
  return value === null || (typeof value === 'number' && Number.isFinite(value) && value > 0 && value <= 1000);
}

export function isCostLevel(value: unknown): value is CostLevel {
  return typeof value === 'string' && (COST_LEVELS as readonly string[]).includes(value);
}

/** Budget recovery must never silently downgrade a review to an untested host. */
export function qualifiedFreeDecision(m:AvailableModel,need:Need) {
  return m.free && m.autoEligible && !m.benched && m.checks?.status==='done' &&
    (m.checks.scores.json??0)>=0.8 && (m.checks.scores.grounded??0)>=0.7 && (checkScore(m,need)??0)>=0.7;
}

/** Selects a model for a need at a level. A choice made for that level and need replaces the automatic one. */
export async function withContentScores(organizationId: string, models: AvailableModel[], need: Need): Promise<AvailableModel[]> {
  if (need !== 'write' && need !== 'review') return models;
  const { contentModelScores } = await import('./contentEvaluations');
  const measured = await contentModelScores(organizationId).catch(() => new Map());
  return models.map(m => ({ ...m, contentScores: measured.get(`${m.profileId}:${m.model}`) ?? m.contentScores }));
}

export async function selectModel(
  organizationId: string,
  need: Need,
  level: CostLevel,
  options: { decisionRecovery?:readonly string[]; models?: AvailableModel[]; settings?: Omit<EngineSettings, 'defaultCostLevel'>; plainTokenBound?: number; editorial?: boolean; operatorPass?: {exclude:readonly string[]; profiles?:readonly string[]; model?:string; paid:boolean} } = {}
): Promise<Selection> {
  const all = await withContentScores(organizationId, options.models ?? (await listAvailableModels()), need);
  const pool = options.decisionRecovery ? all.filter(m=>qualifiedFreeDecision(m,need)&&!options.decisionRecovery!.includes(m.model)) : all;
  const settings = options.settings ?? (await readEngineSettings(organizationId));
  const pass = options.operatorPass;
  const models = !pass ? pool : pool.filter(m =>
    !pass.exclude.includes(m.model) && (!pass.profiles || pass.profiles.includes(m.profileId)) &&
    (!pass.model || m.model === pass.model) && !m.benched && (!pass.paid ||
      (!m.free && m.autoEligible && m.blendedPricePer1M != null &&
       m.blendedPricePer1M <= (settings.priceCeilings.medium ?? Infinity))));
  const pin = settings.overrides?.[level]?.[need];
  if (pin) {
    const pinned = models.find((m) => m.profileId === pin.profileId && m.model === pin.model && !m.benched);
    // At the free level a paid pin does not apply.
    if (pinned && (level !== 'free' || pinned.free)) return { need, level, primary: choice(pinned), fallback: null, backups: backupsFrom(models, need, level, settings.priceCeilings, [choice(pinned)]), source: 'pinned' };
  }
  const auto = options.editorial && need === 'write' ? selectEditorialFrom(models, level, settings.priceCeilings) : selectFrom(models, need, level, settings.priceCeilings);
  const bound = options.plainTokenBound;
  if (!pass?.paid && bound && (auto.primary?.free || level === 'free') && settings.sharedProfile && settings.sharedFrom && +new Date(settings.sharedFrom) <= Date.now()) {
    const remaining = await allowanceRemaining().catch(() => null);
    const candidates = models.filter(m => {
      const pool = openAiPool(m.model);
      return m.profileId === settings.sharedProfile && m.provider === 'openai' && !m.benched && pool && remaining && remaining[pool] >= bound;
    });
    const ranked = rankByPower(candidates, need);
    const best = (need === 'utility' && ranked.find(m => openAiPool(m.model) === 'small')) || ranked[0];
    if (best) auto.sharedChoice = { ...choice(best)!, free: true, sharedAllowance: true };
  }
  return { ...auto, source: auto.primary ? 'auto' : 'none' };
}

export async function saveEngineSettings(
  organizationId: string,
  input: { sharedProfile?: string; defaultCostLevel?: CostLevel; priceCeilings?: Partial<PriceCeilings>; override?: { level: CostLevel; need: Need; profileId: string; model: string } | null; clearOverride?: { level: CostLevel; need: Need } | null; clearAll?: { level?: CostLevel } | null },
  userId: string
): Promise<{ ok: true } | { ok: false; error: string }> {
  const update: Record<string, unknown> = { updatedByUserId: Types.ObjectId.isValid(userId) ? new Types.ObjectId(userId) : undefined };
  if (input.defaultCostLevel) {
    if (!isCostLevel(input.defaultCostLevel)) return { ok: false, error: 'Unknown cost level.' };
    update.defaultCostLevel = input.defaultCostLevel;
  }
  const set: Record<string, unknown> = { ...update };
  for (const [level, ceiling] of Object.entries(input.priceCeilings ?? {})) {
    if (!(PAID_COST_LEVELS as readonly string[]).includes(level) || !isPriceCeiling(ceiling)) return { ok: false, error: 'Price ceilings must be a dollar amount above 0, or empty for none.' };
    set[`priceCeilings.${level}`] = ceiling === null ? null : Math.round(ceiling * 1000) / 1000;
  }
  const unset: Record<string, ''> = {};
  // Move a legacy all-levels choice into per-level choices the first time settings are saved.
  const existing = await AiEngineSettings.findOne({ organizationId }).lean<{ pins?: Pins; overrides?: Overrides }>();
  if (input.sharedProfile !== undefined) {
    if (input.sharedProfile) {
      const valid = (await listAvailableModels()).some(m => m.profileId === input.sharedProfile && m.provider === 'openai' && openAiPool(m.model));
      if (!valid) return { ok: false, error: 'Choose an enabled direct OpenAI credential with an eligible model.' };
      set.sharedProfile = input.sharedProfile;
      set.sharedFrom = new Date((Math.floor(Date.now() / 86400000) + 1) * 86400000);
    } else {
      unset.sharedProfile = '';
      unset.sharedFrom = '';
    }
  }
  const legacy = existing?.pins ?? {};
  for (const need of NEEDS) {
    if (!legacy[need]) continue;
    for (const level of COST_LEVELS) {
      if (existing?.overrides?.[level]?.[need] === undefined) set[`overrides.${level}.${need}`] = legacy[need];
    }
  }
  if (Object.keys(legacy).length) unset.pins = '';
  if (input.override) {
    const { level, need, profileId, model } = input.override;
    if (!isCostLevel(level)) return { ok: false, error: 'Unknown cost level.' };
    if (!(NEEDS as readonly string[]).includes(need)) return { ok: false, error: 'Unknown need.' };
    const available = await listAvailableModels();
    const chosen = available.find((m) => m.profileId === profileId && m.model === model);
    if (!chosen) return { ok: false, error: 'That model is not available from an enabled credential.' };
    if (level === 'free' && !chosen.free) return { ok: false, error: 'The Free level can only use free models.' };
    set[`overrides.${level}.${need}`] = { profileId, model };
  }
  if (input.clearAll) {
    const levels = input.clearAll.level ? [input.clearAll.level] : [...COST_LEVELS];
    if (levels.some((level) => !isCostLevel(level))) return { ok: false, error: 'Unknown cost level.' };
    // Back to automatic for every task: also overrides any legacy all-levels choice still waiting to be moved.
    for (const level of levels) for (const need of NEEDS) set[`overrides.${level}.${need}`] = null;
  }
  if (input.clearOverride) {
    const { level, need } = input.clearOverride;
    if (!isCostLevel(level) || !(NEEDS as readonly string[]).includes(need)) return { ok: false, error: 'Unknown level or need.' };
    set[`overrides.${level}.${need}`] = null;
  }
  await AiEngineSettings.updateOne({ organizationId }, { $set: set, ...(Object.keys(unset).length ? { $unset: unset } : {}) }, { upsert: true });
  return { ok: true };
}

/** The paid ranking the engine uses for a need (for display in the AI Engine window). */
export function rankPaid(models: AvailableModel[], need: Need): AvailableModel[] {
  return rankByPower(paidFor(models, need), need);
}

/**
 * A removed model can't stay chosen: every level/need that picks it (in any organization) goes back
 * to automatic. Returns which choices were cleared, for the administrator.
 */
export async function clearOverridesForModel(profileId: string, model: string): Promise<{ organizationId: string; level: CostLevel; need: Need }[]> {
  const docs = await AiEngineSettings.find({}).select('organizationId pins overrides').lean<{ organizationId: string; pins?: Pins; overrides?: Overrides }[]>();
  const cleared: { organizationId: string; level: CostLevel; need: Need }[] = [];
  for (const doc of docs) {
    const merged = mergeOverrides(doc);
    const set: Record<string, null> = {};
    for (const level of COST_LEVELS) {
      for (const need of NEEDS) {
        const pick = merged[level]?.[need];
        if (pick && pick.profileId === profileId && pick.model === model) {
          set[`overrides.${level}.${need}`] = null;
          cleared.push({ organizationId: doc.organizationId, level, need });
        }
      }
    }
    if (Object.keys(set).length) await AiEngineSettings.updateOne({ organizationId: doc.organizationId }, { $set: set });
  }
  return cleared;
}
