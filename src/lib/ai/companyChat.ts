import { workTrace } from '@/lib/jobs/workTrace';
import { completeReceiptUsage } from '@/lib/ai/control/receiptUsage';
import { itemCapRefusal, recordItemSpend } from '@/lib/ai/control/itemCap';
import 'server-only';
import { randomUUID } from 'crypto';
import mongoose, { Types } from 'mongoose';
import {
  GatewayError,
  invokeModel,
  usesMaxCompletionTokens,
  type GatewayConfiguration,
} from '@nucleas/ai-core/gateway';
import { digestValue } from '@nucleas/ai-core/digest';
import type { ModelRequest } from '@nucleas/ai-contracts';
import { AiModelCheck } from '@/lib/ai/engine/checkResults';
import { decisionReservation } from './control/decisionBudget';
import { getPipelineInferencePolicy } from '@/lib/ai/control/config';
import { releaseRunBudgetWithoutCost, reserveRunBudget, settleRunBudget } from '@/lib/ai/control/budgets';
import { decrementFreePoolRemaining } from '@/lib/ai/control/freePool';
import {
  assertDispatchLockClaimable,
  claimDispatchLock,
  releaseDispatchLock,
  renewDispatchLock,
  scheduleRogly,
  watchAbortReleaseDispatchLock,
} from '@/lib/ai/control/dispatchLock';
import { aiTransaction } from '@/lib/ai/control/transaction';
import { classifyProbeFailure } from '@/lib/ai/probeDiagnostics';
import { isFreeCredential } from '@/lib/ai/rolePipeline/modelMeta';
import { gatewayFromModelProfile } from '@/lib/ai/rolePipeline/profiles';
import { withCacheTally, type CacheTally } from '@nucleas/ai-core/gateway';
import { runIdeToolLoop, type ExtraToolSet } from '@/lib/ai/tools/runToolLoop';
import type { IdeToolProfile } from '@/lib/ai/tools/definitions';
import { imageSearch, webSearch } from '@/lib/ai/tools/webSearch';
import {
  formatImageSearchContext,
  formatResearchResultContext,
  looksLikeImageSearchQuery,
  looksLikeProjectInternalQuery,
  looksLikeWebLookupQuery,
  resolveAssistSearchQuery,
  userTextWithBrowseContext,
  userTextWithRepoContext,
} from '@/lib/ai/tools/serverBrowseAssist';
import { imageHitsToArtifacts, mergeImageArtifacts } from '@/lib/ai/tools/imageSearchArtifacts';
import { formatRepoAssistContext, gatherRepoAssistContext } from '@/lib/ai/tools/serverRepoAssist';
import { estimateCostMicros, lookupModelTokenRate } from '@/lib/ai/pricing/modelRates';
import { estimateAnthropicCallsMicros } from '@/lib/ai/pricing/anthropicCosts';
import { AiBudget, AiRun, AiRunEvent } from '@/lib/models/AiControl';
import type { TeamChatTurn } from '@/lib/ai/teamChat';
import type { ToolArtifact } from '@/lib/ai/tools/executeTool';

const LOCK_MS = 180000;

export function budgetContextMessages<T extends { role: string; content?: string }>(
  messages: T[],
  maxTotalChars = 48000,
  maxSingleMessageChars = 32000
): T[] {
  const budgeted = messages.map((m) => {
    if (!m.content || m.content.length <= maxSingleMessageChars) return m;
    return { ...m, content: m.content.slice(0, maxSingleMessageChars) };
  });

  let total = budgeted.reduce((sum, m) => sum + (m.content?.length ?? 0), 0);
  if (total <= maxTotalChars) return budgeted;

  for (let i = 1; i < budgeted.length - 1 && total > maxTotalChars; i++) {
    const m = budgeted[i];
    if (m.content && m.content.length > 500) {
      const excess = total - maxTotalChars;
      const reduceBy = Math.min(excess, m.content.length - 500);
      budgeted[i] = { ...m, content: m.content.slice(0, m.content.length - reduceBy) };
      total -= reduceBy;
    }
  }

  if (total > maxTotalChars && budgeted.length > 0) {
    const lastIdx = budgeted.length - 1;
    const lastMsg = budgeted[lastIdx];
    if (lastMsg.content) {
      const excess = total - maxTotalChars;
      budgeted[lastIdx] = { ...lastMsg, content: lastMsg.content.slice(0, Math.max(0, lastMsg.content.length - excess)) };
    }
  }

  return budgeted;
}

/**
 * Settled cost of a chat call. Priced from the engine's live price registry first (the prices shown in the
 * AI Engine window), then the local rate table; null only when neither knows the model or usage is missing.
 */
async function settleChatCostMicros(input: {
  noProviderFee: boolean;
  model: string;
  provider?: string;
  profileId?: string;
  inputTokens?: number | null;
  outputTokens?: number | null;
  /** Prompt-cache usage, including per-call native usage for context-dependent pricing. */
  cache?: CacheTally;
}): Promise<number | null> {
  if (input.noProviderFee) return 0;
  if (input.cache?.anthropicCalls?.length) return estimateAnthropicCallsMicros(input.cache.anthropicCalls);
  const recovered = input.inputTokens == null || input.outputTokens == null
    ? completeReceiptUsage(input.cache?.calls, input.model) : null;
  if (recovered) input = { ...input, ...recovered };
  const { inputTokens, outputTokens } = input;
  const full = await fullPriceMicros(input);
  if (full === null || !input.cache || !(input.cache.readTokens || input.cache.writeTokens)) return full;
  const perInput = await priceTokens({ model: input.model, provider: input.provider, profileId: input.profileId, free: false, inputTokens: 1_000_000, outputTokens: 0 }).catch(() => null)
    ?? estimateCostMicros({ model: input.model, inputTokens: 1_000_000, outputTokens: 0 });
  if (!perInput || typeof inputTokens !== 'number' || typeof outputTokens !== 'number') return full;
  return withCachePricing(full, perInput, input.cache, lookupModelTokenRate(input.model)?.cacheReadFactor);
}

/** A full-price cost adjusted for a model's cache read rate and 5-minute cache writes. */
export function withCachePricing(fullMicros: number, inputMicrosPerMillion: number, cache: CacheTally, readFactor = 0.1): number {
  const adjust = ((readFactor - 1) * cache.readTokens + 0.25 * cache.writeTokens) * inputMicrosPerMillion / 1_000_000;
  return Math.max(0, Math.round(fullMicros + adjust));
}

async function fullPriceMicros(input: { model: string; provider?: string; profileId?: string; inputTokens?: number | null; outputTokens?: number | null }): Promise<number | null> {
  const { inputTokens, outputTokens } = input;
  if (typeof inputTokens === 'number' && typeof outputTokens === 'number' && Number.isSafeInteger(inputTokens) && Number.isSafeInteger(outputTokens) && inputTokens >= 0 && outputTokens >= 0) {
    const priced = await priceTokens({ model: input.model, provider: input.provider, profileId: input.profileId, free: false, inputTokens, outputTokens }).catch(() => null);
    if (priced !== null) return priced;
  }
  return estimateCostMicros({ model: input.model, inputTokens, outputTokens });
}

function statusTurn(
  text: string,
  failureCategory: string,
  runId?: string,
  cost?: {
    costMicros?: number | null;
    reservedMicros?: number | null;
    noProviderFee?: boolean;
    debugHint?: string;
    toolsUsed?: string[];
  }
): TeamChatTurn {
  return {
    requestId: randomUUID(),
    role: 'status',
    text,
    failureCategory,
    ...(runId ? { runId } : {}),
    ...(cost?.costMicros !== undefined ? { costMicros: cost.costMicros } : {}),
    ...(cost?.reservedMicros !== undefined ? { reservedMicros: cost.reservedMicros } : {}),
    ...(cost?.noProviderFee !== undefined ? { noProviderFee: cost.noProviderFee } : {}),
    ...(cost?.debugHint ? { debugHint: cost.debugHint.slice(0, 400) } : {}),
    ...(cost?.toolsUsed ? { toolsUsed: cost.toolsUsed } : {}),
  };
}

function appendArtifacts(text: string, artifacts: ToolArtifact[]): string {
  if (!artifacts.length) return text;
  // Search/browse screenshots are shown only via turn.artifacts UI — do not inject
  // markdown list lines (those become orphan captions / broken-image noise).
  const generated = artifacts.filter((item) => !item.assetId.startsWith('imgsearch:'));
  if (!generated.length) return text;
  const safe = generated.map((item) => `- Generated image: ${item.name} (asset ${item.assetId})`);
  return `${text}\n\n${safe.join('\n')}`.slice(0, 8000);
}

const TOOL_NEEDY =
  /\b(image|photo|picture|generate|draw|screenshot|browse|fetch|navigate|web[_ ]?search|search the web|image[_ ]?search)\b/i;

function looksLikeToolNeedyQuery(text: string): boolean {
  return TOOL_NEEDY.test(text.trim());
}

type ChatPhase =
  | 'proactive_browse'
  | 'repo_assist'
  | 'plain_first'
  | 'tool_loop'
  | 'browse_assist_retry'
  | 'plain_retry'
  | 'length_retry'
  | 'empty_content';

function formatDebugHint(parts: Record<string, string | number | boolean | null | undefined>): string {
  return Object.entries(parts)
    .filter(([, value]) => value !== undefined && value !== null && value !== '')
    .map(([key, value]) => `${key}=${String(value)}`)
    .join(' ')
    .slice(0, 400);
}

function gatewayDebugParts(error: unknown): Record<string, string | number | boolean | null | undefined> {
  if (!(error instanceof GatewayError)) {
    return { err: error instanceof Error ? error.name : 'unknown' };
  }
  const details = error.details;
  return {
    code: error.code,
    kind: details?.kind,
    httpStatus: details?.httpStatus,
    finishReason: details?.finishReason,
    contentChars: details?.contentChars,
    hasToolCalls: details?.hasToolCalls,
    hasReasoning: details?.hasReasoning,
    providerMessage: details?.providerMessage,
    validationIssues: details?.validationIssues,
  };
}

function isContextWindowFailure(error: GatewayError): boolean {
  return /(?:context (?:length|window)|maximum context|context.*exceed|too many (?:input )?tokens|token limit.*(?:prompt|input))/i.test(
    error.details?.providerMessage ?? ''
  );
}

import { companyChatAdmissionMessage } from '@/lib/ai/companyChatAdmission';
import { recordModelFailure, recordModelSuccess } from '@/lib/ai/engine/health';
import type { RepositoryEvidenceReceipt } from '@/lib/ai/evidenceReceipts';
import { describeToolCall, type ProgressFn } from '@/lib/ai/progress';
import { sharedTokenFetch, openAiPool } from './control/openAiSharedTokens';
import { backupsFrom, selectFrom, withContentScores, readEngineSettings, type CostLevel, type Need } from '@/lib/ai/engine/select';
import { contextBudgetChars, contextWindowFor, contextWindowFromProviderMessage, listAvailableModels, outputBudgetTokens, priceTokens, recordObservedContextWindow, type AvailableModel } from '@/lib/ai/engine/catalog';

/**
 * Governed IDE chat via a company credential (Direct or AI Team Worker binding).
 * Runs the image/browse tool loop when the host supports tools.
 */
export async function attemptCompanyCredentialChat(input: Parameters<typeof chatUncapped>[0] & { standIn?: StandInOptions | false }): Promise<TeamChatTurn> {
  const once = async (call: Parameters<typeof chatUncapped>[0]) => {
    let release:undefined|(()=>void);
    try {
      const turn = await withCacheTally((tally) => chatUncapped(call, tally,fn=>{release=fn;}));
      recordItemSpend(turn?.noProviderFee === true ? 0 : turn?.costMicros);
      return turn;
    } catch (error) {
      // A transport exception may happen after the provider did billable work.
      recordItemSpend(null);
      throw error;
    } finally {
      release?.();
    }
  };
  const first = await once(input);
  const budgetFallback = Boolean(input.standIn) && canUseFreeBudgetRoute(first);
  if (input.standIn === false || (!budgetFallback && !canUseStandIn(first, input.extraTools)) || mongoose.connection.readyState !== 1) return first;
  // Health tracking may already bench the refused credential, and provider aliases need not match
  // catalog IDs. Use the settled turn's billing policy to decide whether this was a paid call.
  // Free capacity failures can move to another free host, but never start paying here.
  const freeCapacityFallback = budgetFallback || (first.noProviderFee === true && providerRateLimited(first));
  if ((!freeCapacityFallback && first.noProviderFee !== false) || input.signal?.aborted) return first;
  const failedProfiles = new Set([input.modelProfileId]);
  let models = await listAvailableModels().catch(() => [] as AvailableModel[]);
  const settings = await readEngineSettings(input.organizationId).catch(() => null);
  if (!settings) return first;
  const need = input.standIn?.need ?? needOf(input);
  const level = input.standIn?.level ?? settings.defaultCostLevel;
  const attempted: string[] = [];
  let last = first;
  let totalCost = first.costMicros;
  // One replacement after a slow deployment; account refusals are immediate and can try more.
  const limit = budgetFallback ? 1 : new Set(models.map(model => model.profileId)).size;
  for (let attempt = 0; attempt < limit && !input.signal?.aborted; attempt += 1) {
    // Re-rank after each account refusal so sibling models on one empty account do not consume
    // all backup slots. Another credential at the same provider can still have its own credits.
    if (attempt > 0) models = await listAvailableModels().catch(() => [] as AvailableModel[]);
    models = await withContentScores(input.organizationId, models, need);
    const remaining = models.filter(m => !failedProfiles.has(m.profileId));
    const free = remaining.filter(m => m.free && m.provider !== 'orcarouter');
    const rogly = free.filter(m => m.provider === 'rogly');
    const choice = freeCapacityFallback
      ? selectFrom(rogly, need, 'free', settings.priceCeilings).primary ?? selectFrom(free, need, 'free', settings.priceCeilings).primary
      : backupsFrom(remaining, need, level, settings.priceCeilings)[0];
    if (!choice) break;
    attempted.push(choice.model);
    input.onProgress?.(freeCapacityFallback ? `${last.model ?? input.model} is temporarily unavailable; continuing with ${choice.model} at no provider cost.` : `${last.model ?? input.model} could not answer. Trying ${choice.model} within your routing budget.`);
    const turn = await once({ ...input, modelProfileId: choice.profileId, model: choice.model });
    totalCost = typeof totalCost === 'number' && typeof turn.costMicros === 'number' ? totalCost + turn.costMicros : null;
    if (!canUseStandIn(turn, input.extraTools)) {
      if (turn.role === 'assistant') console.warn(`[companyChat] ${input.model} could not answer; ${choice.model} (${choice.label}) answered instead`);
      return { ...turn, model: turn.model ?? choice.model, standInFor: input.model, costMicros: totalCost };
    }
    failedProfiles.add(choice.profileId);
    last = turn;
    if (!providerRefusedAccount(turn) && !providerRateLimited(turn)) break;
  }
  if (last === first && providerRefusedAccount(first) && !freeCapacityFallback && level !== 'free') {
    return { ...first, text: first.text + ' No other eligible paid credential was available for this task within its routing settings.' };
  }
  return last === first ? first : { ...last, costMicros: totalCost, text: `${first.text} Nucleas also tried ${attempted.join(', ')}, which failed too.` };
}

const replayableLookups = new Set([
  'web_search', 'web_fetch', 'browser_navigate', 'image_search',
  'repo_tree', 'repo_read', 'repo_search', 'repo_references', 'repo_history', 'repo_commit',
]);

export function canUseStandIn(turn: TeamChatTurn | undefined, extra?: ExtraToolSet): boolean {
  if (providerRefusedAccount(turn) || providerRateLimited(turn)) {
    return Array.isArray(turn?.toolsUsed) && turn.toolsUsed.every(tool =>
      extra?.definitions.some(def => def.function.name === tool)
        ? extra.replayableReads?.includes(tool) === true
        : replayableLookups.has(tool));
  }
  return Boolean(turn?.role === 'status' && turn.failureCategory === 'unavailable'
    && Array.isArray(turn.toolsUsed) && turn.toolsUsed.length === 0
    && /(?:kind=timeout\b|httpStatus=504\b)/.test(turn.debugHint ?? ''));
}

/** Only an unsent paid reservation refusal on an explicitly routed request can move to free capacity. */
export function canUseFreeBudgetRoute(turn: TeamChatTurn | undefined): boolean {
  return turn?.role === 'status' && turn.failureCategory === 'budget_exhausted' && turn.noProviderFee === false
    && turn.costMicros === 0 && turn.reservedMicros === 0 && !turn.toolsUsed?.length
    && turn.text.startsWith('AI budget cannot reserve ');
}

function providerRateLimited(turn: TeamChatTurn | undefined): boolean {
  return !!turn && turn.role === 'status' && turn.failureCategory !== 'budget_exhausted'
    && (turn.failureCategory === 'rate_limit' || /httpStatus=429\b/.test(turn.debugHint ?? ''));
}

/** Which task a stand-in has to be good at, from how the call is made. */
type StandInOptions = { need?: Need; level?: CostLevel };
function needOf(input: { toolProfile?: IdeToolProfile; includeRepoTools?: boolean; forcePlain?: boolean; extraTools?: ExtraToolSet; includeImageTool?: boolean }): Need {
  if (input.toolProfile === 'repo' || (input.includeRepoTools !== false && !input.forcePlain)) return 'code';
  if (!input.forcePlain || input.extraTools) return 'research';
  return 'write';
}

/**
 * The provider refused the current request on this account. Earlier rounds may have incurred costs: out of credits, an unpaid bill, a bad
 * key. Another provider can do the same work; a rate limit or a timeout is left to the usual retries.
 */
export function providerRefusedAccount(turn: TeamChatTurn | undefined): boolean {
  if (!turn || turn.role !== 'status' || turn.failureCategory === 'budget_exhausted') return false;
  const status = /httpStatus=(\d{3})/.exec(turn.debugHint ?? '')?.[1];
  if (status === '401' || status === '402') return true;
  if (turn.costMicros !== 0) return false;
  return /\b(credits?|prepayment|quota|billing|insufficient (balance|funds)|payment required)\b/i.test(turn.text) && /\b40[123]\b|depleted|exceeded|insufficient|required/i.test(turn.text);
}

/** The strictest JSON mode this model's checks proved, or none when it was never checked. */
export async function jsonFormatFor(profileId: string, model: string, schema?: Record<string, unknown>): Promise<ModelRequest['responseFormat']> {
  if (mongoose.connection.readyState !== 1 || !Types.ObjectId.isValid(profileId)) return undefined;
  const check = await AiModelCheck.findOne({ profileId: new Types.ObjectId(profileId), model }).select('supports').lean<{ supports?: { jsonSchema?: boolean | null; jsonObject?: boolean | null } }>().catch(() => null);
  if (schema && check?.supports?.jsonSchema) return { type: 'json_schema', name: 'result', schema };
  return check?.supports?.jsonObject || check?.supports?.jsonSchema ? { type: 'json_object' } : undefined;
}

async function chatUncapped(input: {
  requireSharedAllowance?: boolean;
  systemPrompt: string;
  organizationId: string;
  projectId: Types.ObjectId;
  userId: string;
  userText: string;
  images?: string[];
  priorTurns: { role: 'user' | 'assistant' | 'status'; text: string }[];
  modelProfileId: string;
  model: string;
  includeImageTool?: boolean;
  projectName?: string;
  /** When false, omit GitHub repo tools (Free Chat). Default true. */
  includeRepoTools?: boolean;
  /** Restrict tool catalog. Plan mode should use `repo`. */
  toolProfile?: IdeToolProfile;
  /** Skip tools (e.g. forced plain completion). */
  forcePlain?: boolean;
  /** Free credentials: skip plain_first and run the tool loop (orchestra dig stages). */
  forceToolLoop?: boolean;
  /** Research jobs supply a structured brief. Let the worker choose searches instead of querying the whole brief. */
  disableLookupAssist?: boolean;
  /** How long a free-model call waits for its turn. Background work can afford more than a person waiting on a reply. */
  interactive?: boolean;
  dispatchWaitMs?: number;
  /** Pre-fetched repo dig from orchestra; skips proactive tryRepoAssistPlain. */
  repoContextBlock?: string;
  /**
   * Raise completion budget (Plan/Build drafts). Hard-capped in this function.
   * Paid hosts also take max(policy.maxOutputTokens, this) so low Admin defaults
   * cannot clip long-form plan output to empty finishReason=length replies.
   */
  maxOutputTokensOverride?: number;
  /** One bounded, text-only decision. The calling policy owns retries. */
  boundedDecision?: boolean;
  /**
   * The reply must be one JSON object. Hosts whose checks passed are held to it (to `schema` when given); others only get
   * the prompt. Plain calls only.
   */
  jsonOutput?: { schema?: Record<string, unknown> };
  /** Bounded research jobs can finish with fewer tool rounds than interactive repository work. */
  maxToolRoundsOverride?: number;
  /** See deadlineAt on the tool loop. */
  toolDeadlineAt?: number;
  stopOnUpstreamFailure?: boolean;
  signal?: AbortSignal;
  /** Live progress: each tool call, described for a person. */
  onProgress?: ProgressFn;
  /** Caller-scoped tools (company capabilities). Presence always selects the tool loop. */
  extraTools?: ExtraToolSet;
}, tally: CacheTally, onHold:(release:()=>void)=>void): Promise<TeamChatTurn> {
  let gateway: GatewayConfiguration;
  let profile: Awaited<ReturnType<typeof gatewayFromModelProfile>>['profile'];
  try {
    ({ gateway, profile } = await gatewayFromModelProfile(input.modelProfileId, input.model));
  } catch (error) {
    if (error instanceof GatewayError) {
      return statusTurn('Company credential or model id is unavailable.', error.code);
    }
    return statusTurn('Company credential or model id is unavailable.', 'configuration');
  }

  if (input.requireSharedAllowance) {
    const settings = await readEngineSettings(input.organizationId);
    if (settings.sharedProfile !== input.modelProfileId || !settings.sharedFrom || +new Date(settings.sharedFrom) > Date.now() ||
        profile.provider !== 'openai' || !openAiPool(gateway.model) || !input.forcePlain || input.toolProfile !== 'none' ||
        input.images?.length || input.extraTools || input.includeRepoTools !== false || input.includeImageTool !== false) {
      return statusTurn('shared_token_allowance unavailable for this request.', 'unavailable');
    }
    gateway = { ...gateway, stream: false, fetcher: sharedTokenFetch(true) };
  }
  const freeCredential = isFreeCredential({ provider: profile.provider, tier: profile.tier, model: gateway.model });
  // The cap on a single piece of work stops further paid calls. Free models carry on.
  const usesRogly = freeCredential && profile.provider !== 'orcarouter' && profile.provider !== 'openrouter';
  const trace = workTrace.getStore();
  const company = trace?.companyId ?? String(input.projectId);
  const queuedAt = Date.now();
  const noProviderFee = freeCredential || Boolean(input.requireSharedAllowance);
  const decisionOutput = Math.max(256, input.maxOutputTokensOverride ?? 8192);
  const bounded = input.boundedDecision && !noProviderFee && input.forcePlain && input.toolProfile==='none' &&
    !input.images?.length && !input.extraTools && !input.priorTurns.length && !input.repoContextBlock && !input.jsonOutput?.schema &&
    input.includeRepoTools===false && input.includeImageTool===false && ['openai','anthropic','google','openrouter'].includes(profile.provider) &&
    process.env.NUCLEAS_DECISION_BUDGET !== 'off';
  const rate = (inputTokens:number,outputTokens:number) => priceTokens({model:gateway.model,provider:profile.provider,profileId:input.modelProfileId,free:false,inputTokens,outputTokens}).catch(()=>null);
  const hold = bounded ? decisionReservation(Buffer.byteLength(input.systemPrompt)+Buffer.byteLength(input.userText),decisionOutput,
    ...await Promise.all([rate(1_000_000,0),rate(0,1_000_000)] as const)) : null;
  const capped = noProviderFee ? null : await itemCapRefusal(String(input.organizationId),hold??0,onHold);
  if (capped) return statusTurn(capped, 'budget_exhausted', undefined, { costMicros: 0, reservedMicros: 0, noProviderFee: false });
  const lockToken = randomUUID();
  let runId: Types.ObjectId;
  let policy: Awaited<ReturnType<typeof getPipelineInferencePolicy>>;
  let reservationMicros = 0;

  try {
    // Claim Rogly capacity in the same transaction as the call receipt.
    const admit = () => aiTransaction(async (session) => {
      policy = await getPipelineInferencePolicy(
        input.organizationId,
        String(input.projectId),
        session,
        { requirePositiveReservation: !noProviderFee }
      );
      reservationMicros = noProviderFee ? 0 : hold ?? policy.reservationMicros;
      const now = new Date();
      if (usesRogly) await assertDispatchLockClaimable(now, session);
      // Company credentials call the org's own provider (OpenAI, local host, etc.).
      // Do not consume platform shared remote spacing/daily counters meant for the Nucleas shared endpoint.

      const [run] = await AiRun.create(
        [
          {
            organizationId: input.organizationId,
            projectId: input.projectId,
            workId: trace?.workId, workRunId: trace?.workRunId,
            ...(usesRogly ? { dispatchWaitMs: Date.now() - queuedAt } : {}),
            role: 'architect',
            status: 'queued',
            createdByUserId: new Types.ObjectId(input.userId),
            inputDigest: digestValue(input.userText.slice(0, 6000)),
            policyDigest: policy.digest,
            model: gateway.model,
            ...(input.requireSharedAllowance ? { funding: 'openai_daily_allowance' } : {}),
            provider: usesRogly ? 'rogly' : profile.provider,
            modelProfileId: new Types.ObjectId(input.modelProfileId),
          },
        ],
        { session }
      );

      if (usesRogly) {
        await claimDispatchLock({
          token: lockToken, company,
          expiresAt: new Date(now.getTime() + LOCK_MS),
          runId: run._id,
          session,
        });
      }

      if (reservationMicros > 0) {
        const period = now.toISOString().slice(0, 7);
        const budgetIds: Types.ObjectId[] = [];
        for (const [scopeKey, limitMicros] of [
          ['organization', policy.organizationLimitMicros],
          [`project:${String(input.projectId)}`, policy.projectLimitMicros],
        ] as const) {
          const budget = await AiBudget.findOneAndUpdate(
            { organizationId: input.organizationId, scopeKey, period },
            { $set: { limitMicros }, $setOnInsert: { spentMicros: 0, reservedMicros: 0 } },
            { session, upsert: true, new: true, runValidators: true }
          );
          budgetIds.push(budget._id);
        }
        await reserveRunBudget(input.organizationId, run._id, budgetIds, reservationMicros, session);
      }
      await AiRun.updateOne(
        { _id: run._id },
        { $set: { status: 'running', startedAt: now, ...(reservationMicros > 0 ? { reservationHeartbeatAt: now } : {}) }, $inc: { revision: 1 } },
        { session }
      );
      return { runId: run._id, policy, reservationMicros };
    });
    const admitted = await (usesRogly
      ? scheduleRogly(admit, { company, interactive: input.interactive ?? !trace, maxWaitMs: input.dispatchWaitMs, signal: input.signal, onWaiting: () => input.onProgress?.('Waiting for the free model, which another job is using') })
      : admit());
    runId = admitted.runId;
    policy = admitted.policy;
    reservationMicros = admitted.reservationMicros;
  } catch (error) {
    if (usesRogly) await releaseDispatchLock(lockToken);
    if (error instanceof GatewayError) {
      return statusTurn(companyChatAdmissionMessage(error.code), error.code);
    }
    if (error instanceof Error && error.name === 'BudgetAdmissionError') return statusTurn(error.message, 'budget_exhausted', undefined, { costMicros: 0, reservedMicros: 0, noProviderFee: freeCredential });
    const reference = randomUUID();
    console.error('[companyChat] admission failed', { reference, model: input.model, error });
    return statusTurn(`AI admission failed before contacting the provider. ${error instanceof Error && /^Mongo/.test(error.name) ? 'The database connection was interrupted.' : 'An internal error prevented the request from starting.'} Reference: ${reference}`, 'admission_failed');
  }

  // Company credentials: only free/local are truly no-fee. Platform Admin "no provider fee"
  // applies to the shared remote endpoint, not org OpenAI/Anthropic keys.

  const stopWatchingAbort = usesRogly ? watchAbortReleaseDispatchLock(input.signal, lockToken) : () => {};
  const slotHeartbeat = usesRogly ? setInterval(() => {
    if (!input.signal?.aborted) void renewDispatchLock({ token: lockToken, expiresAt: new Date(Date.now() + LOCK_MS) })
      .catch(error => console.error('[companyChat] slot renewal failed', error?.name));
  }, LOCK_MS / 3) : null;
  slotHeartbeat?.unref();

  const heartbeat = reservationMicros > 0 ? setInterval(() => {
    void AiRun.updateOne({ _id: runId, status: 'running' }, { $set: { reservationHeartbeatAt: new Date() } })
      .catch(error => console.error('[companyChat] reservation heartbeat failed', error?.name));
  }, 10 * 60_000) : null;
  heartbeat?.unref();

  async function finish(args: {
    actualMicros: number | null;
    status: 'completed' | 'blocked';
    summary: string;
    failureCode?: string;
    result?: { inputTokens?: number | null; outputTokens?: number | null; latencyMs?: number | null };
  }) {
    if (args.status === 'completed' && args.result?.inputTokens == null && args.result?.outputTokens == null) {
      console.warn(`[ai-usage] run ${runId}: the provider for ${input.model ?? 'this model'} reported no token usage`);
    }
    try {
      await aiTransaction(async (session) => {
        await settleRunBudget(input.organizationId, runId, args.actualMicros, session);
        // A blocked run that never sent a provider request cannot have been billed: free its hold now.
        // The cost stays unknown (not zero); a confirmed cost can still be settled later.
        const releaseUnsent = args.status === 'blocked' && args.actualMicros === null && !tally.calls?.length;
        if (releaseUnsent) await releaseRunBudgetWithoutCost(input.organizationId, runId, session);
        if (noProviderFee && reservationMicros > 0) {
          await decrementFreePoolRemaining(reservationMicros, session);
        }
        const run = await AiRun.findOneAndUpdate(
          { _id: runId, organizationId: input.organizationId, projectId: input.projectId },
          {
            $set: {
              status: args.status,
              completedAt: new Date(),
              modelCalls: tally.calls ?? [],
              ...(args.failureCode ? { failureCode: args.failureCode } : {}),
              ...(args.result?.inputTokens != null ? { inputTokens: args.result.inputTokens } : {}),
              ...(args.result?.outputTokens != null ? { outputTokens: args.result.outputTokens } : {}),
              ...(args.result?.latencyMs != null ? { latencyMs: args.result.latencyMs } : {}),
              ...(tally.readTokens ? { cacheReadTokens: tally.readTokens } : {}),
              ...(tally.writeTokens ? { cacheWriteTokens: tally.writeTokens } : {}),
              ...(args.actualMicros !== null ? { costMicros: args.actualMicros } : {}),
            },
            $inc: { revision: 1 },
          },
          { session, new: true }
        );
        if (run) {
          await AiRunEvent.create(
            [
              {
                organizationId: input.organizationId,
                projectId: input.projectId,
                runId: run._id,
                sequence: run.revision,
                type: `run.${args.status}`,
                summary: `${args.summary}${releaseUnsent ? ' No provider request was sent, so the hold was released without recording a cost.' : ''}`.slice(0, 2000),
              },
            ],
            { session }
          );
        }
      });
    } finally {
      stopWatchingAbort();
      // Always clear the shared lock, even if settle/Mongo fails mid-finish.
      if (usesRogly) await releaseDispatchLock(lockToken);
    }
  }

  if (input.signal?.aborted) {
    await finish({
      actualMicros: 0,
      status: 'blocked',
      summary: 'Chat cancelled before dispatch; unused reservation released.',
      failureCode: 'cancelled',
    }).catch(() => undefined);
    return statusTurn('The chat request was cancelled before completion.', 'cancelled', String(runId), {
      costMicros: 0,
      reservedMicros: reservationMicros,
      noProviderFee,
    });
  }

  const history = input.priorTurns
    .filter((turn) => turn.role === 'user' || turn.role === 'assistant')
    .slice(-8)
    .map((turn) => ({ role: turn.role as 'user' | 'assistant', content: turn.text.slice(0, 2000) }));

  // Reasoning models count reasoning tokens against max_completion_tokens; keep headroom for visible text.
  // Plan/Build need large budgets; low Admin maxOutputTokens previously clipped paid hosts to empty length finishes.
  const OUTPUT_HARD_CAP = 8192;
  const standardCap = usesMaxCompletionTokens(gateway.model) ? 8192 : 4096;
  const requestedCap = Math.min(
    OUTPUT_HARD_CAP,
    Math.max(256, input.maxOutputTokensOverride ?? standardCap)
  );
  let maxOutputTokens = noProviderFee || hold !== null
    ? requestedCap
    : Math.min(OUTPUT_HARD_CAP, Math.max(requestedCap, policy.maxOutputTokens));
  // Prompts are sized to this model's real context window, not a fixed pilot cap.
  let contextTokens = await contextWindowFor(gateway.model, profile.provider, freeCredential, input.modelProfileId).catch(() => (freeCredential ? 16_000 : 64_000));
  maxOutputTokens = outputBudgetTokens(contextTokens, maxOutputTokens);
  let contextChars = contextBudgetChars(contextTokens, maxOutputTokens);

  // Only release a rejection automatically when no earlier call could have incurred usage.
  let failedToolUsage: { inputTokens?: number | null; outputTokens?: number | null } | undefined;
  let priorInference = false;
  const attemptedTools: string[] = [];
  let uncertainInference = false;
  const rejectedBeforeInference = (error: unknown) => error instanceof GatewayError
    && [400, 401, 402, 403, 404, 422, 429].includes(error.details?.httpStatus ?? 0);
  try {
    let loop: Awaited<ReturnType<typeof runIdeToolLoop>> | undefined;
    let browseAssisted = false;
    let phase: ChatPhase = 'tool_loop';
    let lastError: unknown;
    const usePlain = Boolean(input.forcePlain) || input.toolProfile === 'none';
    const isImageLookup = !input.disableLookupAssist && looksLikeImageSearchQuery(input.userText);
    const projectInternal = looksLikeProjectInternalQuery(input.userText, input.projectName);
    const isLookup = !input.disableLookupAssist && !projectInternal && !isImageLookup && looksLikeWebLookupQuery(input.userText);
    const toolNeedy = looksLikeToolNeedyQuery(input.userText);
    const repoToolsOn = input.includeRepoTools !== false;
    const repoContextBlock = input.repoContextBlock?.trim() ?? '';
    const userTextForModel = repoContextBlock
      ? userTextWithRepoContext(input.userText, repoContextBlock, {
          maxChars: 30_000,
          maxUserChars: 12_000,
        })
      : input.userText;
    /**
     * Prefer the tool loop for paid hosts and project IDE (repo_*).
     * Free Chat without repo tools: Nucleas assist covers web/image digs; only force the
     * tool loop for generate/draw-style asks (toolNeedy with no assist path) or forceToolLoop.
     */
    const preferToolLoop =
      Boolean(input.forceToolLoop) ||
      Boolean(input.extraTools) ||
      (repoToolsOn && (toolNeedy || isLookup || projectInternal)) ||
      (!freeCredential && toolNeedy) ||
      (freeCredential && !repoToolsOn && toolNeedy && !isLookup && !isImageLookup);

    const priorUserTexts = input.priorTurns
      .filter((turn) => turn.role === 'user')
      .map((turn) => turn.text);
    const assistSearchQuery = resolveAssistSearchQuery(input.userText, priorUserTexts);

    async function learnContextLimit(error: unknown): Promise<boolean> {
      if (!(error instanceof GatewayError) || !isContextWindowFailure(error)) return false;
      const observed = contextWindowFromProviderMessage(error.details?.providerMessage);
      if (!observed) return false;
      contextTokens = Math.min(contextTokens, observed);
      maxOutputTokens = outputBudgetTokens(contextTokens, Math.min(maxOutputTokens, 1800));
      contextChars = Math.floor(contextBudgetChars(contextTokens, maxOutputTokens) * 0.75);
      await recordObservedContextWindow(input.modelProfileId, gateway.model, observed).catch(() => undefined);
      input.onProgress?.('Reducing the request to fit the deployment context window');
      return true;
    }

    let responseFormat = input.jsonOutput && usePlain ? await jsonFormatFor(input.modelProfileId, gateway.model, input.jsonOutput.schema) : undefined;

    async function plainInvoke(args: {
      systemExtra: string;
      userContent: string;
    }, contextRetry = false): ReturnType<typeof invokeModel> {
      const rawMessages = [
        {
          role: 'system' as const,
          content: `${input.systemPrompt} ${args.systemExtra}`,
        },
        ...history,
        { role: 'user' as const, content: args.userContent },
      ];
      const budgeted = budgetContextMessages(rawMessages, contextChars, contextChars);
      try { const result = await invokeModel(
        gateway,
        {
          role: 'architect',
          images:input.images,
          messages: budgeted as [{ role: 'system' | 'user' | 'assistant'; content: string }, ...{ role: 'system' | 'user' | 'assistant'; content: string }[]],
          maxOutputTokens,
          ...(responseFormat ? { responseFormat } : {}),
        },
        { signal: input.signal }
      ); priorInference = true; return result; } catch (error) {
        // The host refused the format itself, before doing any work. The prompt still asks for JSON.
        if (responseFormat && error instanceof GatewayError && [400, 422].includes(error.details?.httpStatus ?? 0) && !isContextWindowFailure(error)) {
          responseFormat = undefined;
          return plainInvoke(args, contextRetry);
        }
        if (!rejectedBeforeInference(error)) uncertainInference = true;
        if (!contextRetry && await learnContextLimit(error)) return plainInvoke(args, true);
        throw error;
      }
    }

    /** One soft retry when the free host returns 502/504 after Nucleas already gathered context. */
    async function plainInvokeAfterAssist(args: {
      systemExtra: string;
      userContent: string;
    }) {
      try {
        return await plainInvoke(args);
      } catch (error) {
        const status =
          error instanceof GatewayError ? error.details?.httpStatus : undefined;
        const retryable =
          freeCredential &&
          error instanceof GatewayError &&
          error.code === 'unavailable' &&
          (status === 502 || status === 504);
        if (!retryable) throw error;
        await new Promise((resolve) => setTimeout(resolve, 800));
        return plainInvoke(args);
      }
    }

    async function tryBrowseAssistPlain(systemExtra: string): Promise<{
      content: string;
      toolCallsMade: string[];
      artifacts: ToolArtifact[];
      inputTokens: number | null;
      outputTokens: number | null;
      latencyMs: number;
    } | null> {
      if (!freeCredential || !isLookup) return null;
      // Project IDE has repo tools — let the tool loop choose repo_* vs web.
      if (input.includeRepoTools !== false) return null;
      const [search, images] = await Promise.all([
        webSearch(assistSearchQuery, {
          signal: input.signal,
          depth: 'deep',
          organizationId: input.organizationId,
        }),
        imageSearch(assistSearchQuery, {
          signal: input.signal,
          organizationId: input.organizationId,
        }),
      ]);
      browseAssisted = true;
      const toolsUsed = search.toolsUsed?.length ? [...search.toolsUsed] : ['web_search'];
      if (!toolsUsed.includes('image_search')) toolsUsed.push('image_search');
      const mergedImages = [
        ...images.hits,
        ...(search.pageImages ?? []),
      ];
      const imageBlock =
        mergedImages.length > 0
          ? formatImageSearchContext({
              ...images,
              hits: mergedImages.slice(0, 8),
              hitCount: Math.min(mergedImages.length, 8),
              note:
                images.hitCount > 0
                  ? images.note
                  : `Found ${Math.min(mergedImages.length, 8)} image(s) from page renders / image search.`,
            })
          : formatImageSearchContext(images);
      const block = `${formatResearchResultContext(search)}\n\n${imageBlock}`.slice(0, 10000);
      const artifacts = mergeImageArtifacts(
        imageHitsToArtifacts(images.hits),
        imageHitsToArtifacts(search.pageImages ?? [])
      );
      const plain = await plainInvokeAfterAssist({
        systemExtra: `${systemExtra} Answer directly in clear markdown (headings, bullet lists, [links](url)). Do not call tools. Do not use markdown image syntax (![alt](url))—screenshots render only as attached UI thumbnails. Nucleas already ran a full research stack (${toolsUsed.join(', ')}): search, page fetch, and image discovery${toolsUsed.includes('browser_navigate') ? ' plus Playwright page render' : ''}. Summarize those sources—never say you cannot browse, that tools were unavailable, or that no images were found when image results or thumbnails are present. Prefer compact facts and clickable source links.`,
        userContent: userTextWithBrowseContext(input.userText, block),
      });
      return {
        content: plain.content,
        toolCallsMade: toolsUsed,
        artifacts,
        inputTokens: plain.inputTokens,
        outputTokens: plain.outputTokens,
        latencyMs: plain.latencyMs,
      };
    }

    async function tryImageAssistPlain(systemExtra: string): Promise<{
      content: string;
      toolCallsMade: string[];
      artifacts: ToolArtifact[];
      inputTokens: number | null;
      outputTokens: number | null;
      latencyMs: number;
    } | null> {
      if (!freeCredential || !isImageLookup) return null;
      const search = await imageSearch(assistSearchQuery, {
        signal: input.signal,
        organizationId: input.organizationId,
      });
      browseAssisted = true;
      const toolsUsed = search.toolsUsed?.length ? search.toolsUsed : ['image_search'];
      const block = formatImageSearchContext(search);
      const artifacts = imageHitsToArtifacts(search.hits);
      const plain = await plainInvokeAfterAssist({
        systemExtra: `${systemExtra} Answer directly in clear markdown. Do not call tools. Do not use markdown image syntax (![alt](url))—thumbnails are attached in the UI. Nucleas already ran image_search; you may mention image page/source links as normal [links](url). Never invent URLs or claim no images if results/artifacts exist.`,
        userContent: userTextWithBrowseContext(input.userText, block),
      });
      return {
        content: plain.content,
        toolCallsMade: toolsUsed,
        artifacts,
        inputTokens: plain.inputTokens,
        outputTokens: plain.outputTokens,
        latencyMs: plain.latencyMs,
      };
    }

    async function tryRepoAssistPlain(systemExtra: string): Promise<{
      content: string;
      toolCallsMade: string[];
      artifacts: ToolArtifact[];
      inputTokens: number | null;
      outputTokens: number | null;
      latencyMs: number;
      evidenceReceipts?: RepositoryEvidenceReceipt[];
    } | null> {
      if (!repoToolsOn) return null;
      if (!projectInternal && !input.forceToolLoop) return null;
      phase = 'repo_assist';
      const dig = await gatherRepoAssistContext({
        organizationId: input.organizationId,
        projectId: input.projectId,
        userText: input.userText,
      });
      browseAssisted = true;
      const plain = await plainInvokeAfterAssist({
        systemExtra: `${systemExtra} Answer directly. Do not call tools. Nucleas already ran repo_tree/repo_read; ground your answer in the provided repository dig. Do not claim tools failed. If the dig says the repo is unbound, tell the user to bind GitHub / connect the GitHub App.`,
        userContent: userTextWithRepoContext(input.userText, formatRepoAssistContext(dig), {
          maxChars: 30_000,
        }),
      });
      return {
        content: plain.content,
        toolCallsMade: dig.toolsUsed.length ? dig.toolsUsed : ['repo_tree'],
        artifacts: [],
        inputTokens: plain.inputTokens,
        outputTokens: plain.outputTokens,
        latencyMs: plain.latencyMs,
        evidenceReceipts: dig.evidenceReceipts,
      };
    }

    function isEmptyLengthToolFailure(error: unknown): boolean {
      if (!(error instanceof GatewayError) || error.code !== 'invalid_response') return false;
      const kind = error.details?.kind;
      const finishReason = error.details?.finishReason;
      return kind === 'empty_content' || finishReason === 'length';
    }

    /** One retry with a larger completion budget when the host returns empty + finish_reason=length. */
    async function retryPlainAfterLengthLimit(systemExtra: string): Promise<{
      content: string;
      toolCallsMade: string[];
      artifacts: ToolArtifact[];
      inputTokens: number | null;
      outputTokens: number | null;
      latencyMs: number;
    }> {
      phase = 'length_retry';
      maxOutputTokens = outputBudgetTokens(
        contextTokens,
        Math.min(OUTPUT_HARD_CAP, Math.max(maxOutputTokens * 2, 4096))
      );
      contextChars = contextBudgetChars(contextTokens, maxOutputTokens);
      const plain = await plainInvoke({
        systemExtra: `${systemExtra} The previous attempt hit the output token limit before any visible text. Finish the full answer now in one shot. Do not call tools.`,
        userContent: userTextForModel,
      });
      return {
        content: plain.content,
        toolCallsMade: [],
        artifacts: [],
        inputTokens: plain.inputTokens,
        outputTokens: plain.outputTokens,
        latencyMs: plain.latencyMs,
      };
    }

    async function runToolLoopPhase() {
      phase = 'tool_loop';
      const deepRepo =
        repoToolsOn && (projectInternal || Boolean(input.forceToolLoop) || Boolean(repoContextBlock));
      const rawMessages = [
        { role: 'system' as const, content: input.systemPrompt },
        ...history,
        { role: 'user' as const, content: userTextForModel },
      ];
      const budgeted = budgetContextMessages(rawMessages, contextChars, contextChars);
      try { const result = await runIdeToolLoop({
        gateway,
        messages: budgeted,
        contextChars,
        maxOutputTokens,
        includeImageTool: input.includeImageTool !== false,
        includeRepoTools: input.includeRepoTools !== false,
        toolProfile: input.toolProfile ?? 'full',
        deadlineAt: input.toolDeadlineAt,
        maxRounds: input.maxToolRoundsOverride !== undefined ? Math.max(1, Math.min(32, Math.floor(input.maxToolRoundsOverride))) : deepRepo ? 32 : input.extraTools ? 10 : undefined,
        organizationId: input.organizationId,
        projectId: input.projectId,
        userId: input.userId,
        runId,
        signal: input.signal,
        extraTools: input.extraTools,
        onToolCall: (name, argsJson) => { attemptedTools.push(name); input.onProgress?.(describeToolCall(name, argsJson)); },
        onModelResponse: () => { priorInference = true; },
      }); priorInference = true; return result; } catch (error) {
        // Each failed attempt used tokens of its own, so they add up rather than replace each other.
        const failed = (error as { usage?: typeof failedToolUsage })?.usage;
        if (failed?.inputTokens != null || failed?.outputTokens != null) {
          failedToolUsage = {
            inputTokens: (failedToolUsage?.inputTokens ?? 0) + (failed.inputTokens ?? 0),
            outputTokens: (failedToolUsage?.outputTokens ?? 0) + (failed.outputTokens ?? 0),
          };
        }
        if (!rejectedBeforeInference(error)) uncertainInference = true;
        throw error;
      }
    }

    if (usePlain) {
      phase = 'plain_first';
      try {
        const plain = await plainInvoke({
          systemExtra: 'Tools are disabled for this turn; answer from knowledge only. Do not call tools.',
          userContent: userTextForModel,
        });
        loop = {
          content: plain.content,
          toolCallsMade: [],
          artifacts: [],
          inputTokens: plain.inputTokens,
          outputTokens: plain.outputTokens,
          latencyMs: plain.latencyMs,
        };
      } catch (plainError) {
        lastError = plainError;
        if (isEmptyLengthToolFailure(plainError) && hold===null) {
          try {
            loop = await retryPlainAfterLengthLimit(
              'Tools are disabled for this turn; answer from knowledge only.'
            );
          } catch (retryError) {
            lastError = retryError;
            throw retryError;
          }
        } else {
          const retryBrowse =
            freeCredential &&
            (plainError instanceof GatewayError
              ? plainError.code === 'unavailable' || plainError.code === 'invalid_response'
              : isLookup || isImageLookup);
          if (!retryBrowse) throw plainError;
          phase = 'browse_assist_retry';
          const assisted =
            (await tryImageAssistPlain('Tools are disabled for this turn.')) ??
            (await tryBrowseAssistPlain('Tools are disabled for this turn.'));
          if (!assisted) throw plainError;
          loop = assisted;
        }
      }
    } else if (freeCredential) {
      let resolved = false;

      if (isImageLookup) {
        phase = 'proactive_browse';
        try {
          const assisted = await tryImageAssistPlain(
            'Prefer Nucleas image_search for finding existing web images.'
          );
          if (assisted) {
            loop = assisted;
            resolved = true;
          }
        } catch (browseError) {
          lastError = browseError;
        }
      }

      if (!resolved && isLookup) {
        phase = 'proactive_browse';
        try {
          const assisted = await tryBrowseAssistPlain(
            'Prefer Nucleas web_search for this factual lookup.'
          );
          if (assisted) {
            loop = assisted;
            resolved = true;
          }
        } catch (browseError) {
          lastError = browseError;
          // Fall through to plain / tools; never surface raw search errors alone.
        }
      }

      if (
        !resolved &&
        !repoContextBlock &&
        (projectInternal || Boolean(input.forceToolLoop)) &&
        repoToolsOn
      ) {
        try {
          const assisted = await tryRepoAssistPlain(
            'Prefer Nucleas repo dig for this project-internal question.'
          );
          if (assisted) {
            loop = assisted;
            resolved = true;
          }
        } catch (repoError) {
          lastError = repoError;
        }
      }

      if (!resolved && !preferToolLoop) {
        phase = 'plain_first';
        try {
          const plain = await plainInvoke({
            systemExtra: 'Answer directly and briefly. Do not call tools.',
            userContent: userTextForModel,
          });
          loop = {
            content: plain.content,
            toolCallsMade: [],
            artifacts: [],
            inputTokens: plain.inputTokens,
            outputTokens: plain.outputTokens,
            latencyMs: plain.latencyMs,
          };
          resolved = true;
        } catch (plainError) {
          lastError = plainError;
        }
      }

      if (!resolved && (preferToolLoop || !loop)) {
        try {
          loop = await runToolLoopPhase();
          resolved = true;
        } catch (toolError) {
          lastError = toolError;
          // Do not misclassify context HTTP 400s as unsupported tools or lose the
          // authoritative limit in a subsequent browse-assist error.
          if (toolError instanceof GatewayError && isContextWindowFailure(toolError)) {
            await learnContextLimit(toolError);
            throw toolError;
          }
          const isUnsupportedToolHost =
            freeCredential &&
            toolError instanceof GatewayError &&
            (toolError.details?.httpStatus === 400 || toolError.code === 'invalid_response');
          if (input.stopOnUpstreamFailure && !isUnsupportedToolHost) throw toolError;
          phase = 'browse_assist_retry';
          let assisted: Awaited<ReturnType<typeof tryBrowseAssistPlain>> = null;
          try {
            assisted =
              (repoContextBlock
                ? null
                : await tryRepoAssistPlain(
                    'Nucleas already inspected the repository; answer from the dig results. Do not claim tools failed.'
                  )) ??
              (await tryImageAssistPlain(
                'Nucleas already gathered image results; answer from them. Do not claim tools failed.'
              )) ??
              (await tryBrowseAssistPlain(
                'Nucleas already gathered web research; answer from it. Do not claim tools failed.'
              ));
          } catch (assistError) {
            lastError = isEmptyLengthToolFailure(toolError) ? toolError : assistError;
            assisted = null;
          }
          if (assisted) {
            loop = assisted;
            resolved = true;
          } else {
            phase = 'plain_retry';
            try {
              const plain = await plainInvoke({
                systemExtra:
                  projectInternal || browseAssisted
                    ? 'Could not read the repository this turn; say what blocked it if known. Do not invent file contents. Do not call tools.'
                    : 'Could not complete tools this turn; answer carefully without inventing repo file contents. Do not call tools.',
                userContent: userTextForModel,
              });
              loop = {
                content: plain.content,
                toolCallsMade: [],
                artifacts: [],
                inputTokens: plain.inputTokens,
                outputTokens: plain.outputTokens,
                latencyMs: plain.latencyMs,
              };
              resolved = true;
            } catch (plainError) {
              lastError = plainError;
              if (isEmptyLengthToolFailure(plainError) || isEmptyLengthToolFailure(toolError)) {
                try {
                  loop = await retryPlainAfterLengthLimit(
                    'Write the complete answer from context you have. Do not invent missing file contents. Do not call tools.'
                  );
                  resolved = true;
                } catch (retryError) {
                  lastError = retryError;
                  throw retryError;
                }
              } else {
                // Preserve authentication, rate-limit, HTTP, and transport failures.
                // No assist result does not mean that web search failed (project
                // chat intentionally skips web assist).
                throw plainError;
              }
            }
          }
        }
      }

      if (!resolved || !loop) {
        throw lastError instanceof Error
          ? lastError
          : new GatewayError('invalid_response', { kind: 'unresolved' });
      }
    } else {
      try {
        loop = await runToolLoopPhase();
      } catch (toolError) {
        lastError = toolError;
        if (input.stopOnUpstreamFailure) throw toolError;
        const retryableGateway =
          toolError instanceof GatewayError &&
          (toolError.code === 'unavailable' || toolError.code === 'invalid_response');
        if (!retryableGateway) throw toolError;
        phase = 'browse_assist_retry';
        let assisted: Awaited<ReturnType<typeof tryRepoAssistPlain>> = null;
        try {
          assisted = repoContextBlock
            ? null
            : await tryRepoAssistPlain(
                'Nucleas already inspected the repository; answer from the dig results. Do not claim tools failed.'
              );
        } catch (assistError) {
          lastError = assistError;
          assisted = null;
        }
        if (assisted) {
          loop = assisted;
        } else if (isEmptyLengthToolFailure(toolError)) {
          loop = await retryPlainAfterLengthLimit(
            projectInternal
              ? 'Write the complete answer from repository context you have. Do not invent file contents. Do not call tools.'
              : 'Write the complete answer carefully. Do not invent repo file contents. Do not call tools.'
          );
        } else {
          phase = 'plain_retry';
          try {
            const plain = await plainInvoke({
              systemExtra: projectInternal
                ? 'Could not read the repository this turn; say what blocked it if known. Do not invent file contents. Do not call tools.'
                : 'Could not complete tools this turn; answer carefully without inventing repo file contents. Do not call tools.',
              userContent: userTextForModel,
            });
            loop = {
              content: plain.content,
              toolCallsMade: [],
              artifacts: [],
              inputTokens: plain.inputTokens,
              outputTokens: plain.outputTokens,
              latencyMs: plain.latencyMs,
            };
          } catch (plainError) {
            if (isEmptyLengthToolFailure(plainError)) {
              loop = await retryPlainAfterLengthLimit(
                'Write the complete answer now. Do not call tools.'
              );
            } else {
              throw plainError;
            }
          }
        }
      }
    }

    if (!loop) {
      throw new GatewayError('invalid_response', { kind: 'unresolved', contentChars: 0 });
    }

    if (failedToolUsage?.inputTokens != null) loop.inputTokens = (loop.inputTokens ?? 0) + failedToolUsage.inputTokens;
    if (failedToolUsage?.outputTokens != null) loop.outputTokens = (loop.outputTokens ?? 0) + failedToolUsage.outputTokens;
    const content = appendArtifacts(loop.content, loop.artifacts).trim();
    if (!content) {
      phase = 'empty_content';
      const hint = formatDebugHint({
        phase,
        browseAssisted,
        contentChars: 0,
        tools: loop.toolCallsMade.join(',') || 'none',
      });
      await finish({
        actualMicros: await settleChatCostMicros({
          provider: profile.provider ?? undefined,
          profileId: input.modelProfileId,
          cache: tally,
          noProviderFee,
          model: gateway.model,
          inputTokens: loop.inputTokens,
          outputTokens: loop.outputTokens,
        }),
        status: 'blocked',
        summary: `Model returned empty chat content. ${hint}`.slice(0, 500),
        failureCode: 'invalid_response',
        result: loop,
      });
      return statusTurn(
        browseAssisted
          ? 'Browse ran on Nucleas but the model returned no usable text. Check that the model id is loaded and the endpoint accepts plain chat requests.'
          : 'The model returned an empty reply. No assistant content was stored.',
        'invalid_response',
        String(runId),
        {
          costMicros: await settleChatCostMicros({
          provider: profile.provider ?? undefined,
          profileId: input.modelProfileId,
          cache: tally,
            noProviderFee,
            model: gateway.model,
            inputTokens: loop.inputTokens,
            outputTokens: loop.outputTokens,
          }),
          reservedMicros: reservationMicros,
          noProviderFee,
          debugHint: hint,
        }
      );
    }

    const settled = await settleChatCostMicros({
          provider: profile.provider ?? undefined,
          profileId: input.modelProfileId,
          cache: tally,
      noProviderFee,
      model: gateway.model,
      inputTokens: loop.inputTokens,
      outputTokens: loop.outputTokens,
    });
    await finish({
      actualMicros: settled,
      status: 'completed',
      summary: `Chat completed${loop.toolCallsMade.length ? ` with tools: ${loop.toolCallsMade.join(',')}` : ''}${browseAssisted ? ' (Nucleas browse assist)' : ''} phase=${phase}.`.slice(
        0,
        500
      ),
      result: loop,
    });
    // A working call clears any bench on this credential or model.
    void recordModelSuccess(input.modelProfileId, gateway.model).catch(() => undefined);
    return {
      requestId: randomUUID(),
      role: 'assistant',
      text: content,
      runId: String(runId),
      costMicros: settled,
      reservedMicros: reservationMicros,
      noProviderFee,
      artifacts: loop.artifacts,
      toolsUsed: loop.toolCallsMade,
      evidenceReceipts: loop.evidenceReceipts,
      evidence: loop.evidence,
    };
  } catch (error) {
    const errorUsage = completeReceiptUsage(tally.calls, gateway.model)
      ?? failedToolUsage ?? (error as { usage?: { inputTokens?: number; outputTokens?: number } })?.usage;
    const failureCode = error instanceof GatewayError ? error.code : classifyProbeFailure(error);
    const hint = formatDebugHint({
      phase: 'failed',
      ...gatewayDebugParts(error),
      probe: failureCode,
    });
    const confirmedRejection = rejectedBeforeInference(error) && !priorInference && !uncertainInference
      && !(errorUsage?.inputTokens || errorUsage?.outputTokens);
    const errorCost = noProviderFee || confirmedRejection
      ? 0
      : errorUsage
      ? await settleChatCostMicros({
          provider: profile.provider ?? undefined,
          profileId: input.modelProfileId,
          cache: tally,
          noProviderFee,
          model: gateway.model,
          inputTokens: errorUsage.inputTokens,
          outputTokens: errorUsage.outputTokens,
        })
      : null;
    await finish({
      actualMicros: errorCost,
      result: errorUsage,
      status: 'blocked',
      summary: `Chat model/tool call failed after admission. ${confirmedRejection ? "Confirmed rejection before inference; unused reservation released. " : ""}${hint}`.slice(0, 500),
      failureCode,
    }).catch(() => undefined);

    if (error instanceof GatewayError) {
      // Rejected keys, unpaid accounts and refused models are benched so selection picks elsewhere.
      await recordModelFailure({
        provider: profile.provider,
        organizationId: input.organizationId,
        profileId: input.modelProfileId,
        model: gateway.model,
        httpStatus: error.details?.httpStatus,
        message: error.details?.providerMessage,
        code: error.code,
        kind: error.details?.kind,
        reason: error.details?.providerReason,
        retryAfterSeconds: error.details?.retryAfterSeconds,
      }).catch(() => undefined);
      if (error.details?.httpStatus === 504) {
        return statusTurn(
          'HTTP 504 (upstream timeout): The upstream model gateway timed out. Please try again.',
          error.code,
          String(runId),
          {
            costMicros: errorCost,
            reservedMicros: reservationMicros,
            noProviderFee,
            debugHint: hint,
            toolsUsed: [...attemptedTools],
          }
        );
      }
      const contextWindowFailure = isContextWindowFailure(error);
      if (contextWindowFailure) {
        const observed = contextWindowFromProviderMessage(error.details?.providerMessage);
        if (observed) await recordObservedContextWindow(input.modelProfileId, gateway.model, observed).catch(() => undefined);
      }
      const messagesByCode: Record<GatewayError['code'], string> = {
        configuration: 'Inference is not configured for this chat.',
        credentials: 'Remote authentication was rejected.',
        rate_limit: 'The remote provider rate-limited this request.',
        unavailable: contextWindowFailure
          ? 'The model rejected the request because it exceeded that deployment’s context window. Nucleas recorded the reported limit so the retry can use a smaller request.'
          : error.details?.kind === 'timeout'
          ? `${gateway.model.split('/').pop()} took longer than ${Math.round((gateway.timeoutMs ?? 60000) / 1000)} seconds to answer and was stopped.`
          : freeCredential
          ? error.details?.httpStatus
            ? `Local model gateway returned HTTP ${error.details.httpStatus}. Check the saved model ID and the provider/router logs for this request.`
            : 'Local model request failed before a usable response was received. See the diagnostic details below; this does not establish that web search failed.'
          : 'The remote model endpoint was unreachable or returned an error.',
        invalid_response: freeCredential
          ? error.details?.finishReason === 'length' || error.details?.kind === 'empty_content'
            ? 'The model hit its output token limit before producing text.'
            : 'This free/local host returned an invalid response. Check that the model id is loaded and the endpoint accepts the request (including tools if used). Browse may have run on Nucleas without usable model text.'
          : error.details?.finishReason === 'length' || error.details?.kind === 'empty_content'
            ? 'The remote model hit its output token limit before producing text.'
            : error.details?.kind === 'request_schema'
              ? `Nucleas stopped this request before sending it to the model provider because the request failed its own checks${error.details.validationIssues ? `: ${error.details.validationIssues}` : ''}.`
            : error.details?.kind === 'schema'
              ? `The model provider returned an unexpected response format${error.details.validationIssues ? `: ${error.details.validationIssues}` : ''}.`
              : error.details?.kind === 'too_large'
                ? 'The model provider response exceeded the supported response size.'
                : 'The model provider returned an unreadable response.',
        cancelled: 'The chat request was cancelled before completion.',
      };
      // Say what the provider said (HTTP status and its own message) so failures are actionable.
      const providerNote = error.details?.httpStatus
        ? ` ${profile.label || 'Model provider'} returned HTTP ${error.details.httpStatus}${error.details.providerMessage ? `: ${error.details.providerMessage}` : ''}.`
        : '';
      return statusTurn(`${messagesByCode[error.code]}${providerNote}`, error.code, String(runId), {
        costMicros: errorCost,
        reservedMicros: reservationMicros,
        noProviderFee,
        debugHint: hint,
        toolsUsed: [...attemptedTools],
      });
    }
    return statusTurn('The model call failed.', failureCode, String(runId), {
      costMicros: errorCost,
      reservedMicros: reservationMicros,
      noProviderFee,
      debugHint: hint,
      toolsUsed: [...attemptedTools],
    });
  } finally {
    if (slotHeartbeat) clearInterval(slotHeartbeat);
    if (heartbeat) clearInterval(heartbeat);
  }
}
