import 'server-only';
import { Types } from 'mongoose';
import { attemptCompanyCredentialChat } from '@/lib/ai/companyChat';
import { assistantLedgerProjectId } from '@/lib/ai/company/assistantLedger';
import { readEngineSettings, selectModel, type CostLevel, type Need, type ModelChoice } from './select';

/**
 * The one way a feature asks the AI engine for a single plain-text answer. The organization's cost level
 * (or an explicit one) and its per-level choices decide the model for the need, so free models do the
 * work wherever the level says they do. At the medium level a failed free model is retried once on the
 * level's paid pick; low and free never pay to retry. When a paid model is the one that fails (out of
 * credits, no response), the next best paid models for the task are tried in turn. The model that answered is returned so callers can
 * record the path.
 */
export interface EngineAnswer {
  text: string;
  model: string;
  /** True when the free primary failed and the paid fallback answered. */
  usedFallback: boolean;
  /** What every attempt for this answer cost together, when anything was charged. */
  costMicros?: number;
}

export interface EngineAttempt { model: string; free: boolean; costMicros: number | null; error?: string; source?: 'auto' | 'pinned' }
type AskInput = { freeDecisionOnly?:boolean; boundedDecision?:boolean; interactive?: boolean; organizationId: string; userId: string; projectId?: string; system: string; user: string; images?: string[]; maxTokens: number; signal?: AbortSignal; attemptTimeoutMs?: number; attemptDeadlineAt?: number; maxAttempts?: number; validate?: (text: string) => string | null; onAttempt?: (attempt: EngineAttempt) => void; onFailure?: (failure: EngineFailure) => void; onCost?: (micros: number) => void; onStandIn?: (model: string) => void };

/** The shared AI budget said no. Skip equivalent paid requests. A qualified free route may still be available. */
export function budgetRefusal(reason: string): boolean {
  return /AI budget cannot reserve|AI budget scope is unavailable|AI admission failed/i.test(reason);
}

/** Why a model gave no answer, for the caller's logs: which model, and what went wrong. */
export interface EngineFailure {
  model: string;
  reason: string;
}

/** A failure that takes the whole credential with it (no credits, bad key), so its other models are skipped too. */
export function credentialWideFailure(reason: string): boolean {
  return /credit|quota|billing|insufficient|payment|balance|unauthori[sz]ed|invalid.{0,12}key|api key|\b40[123]\b/i.test(reason);
}

async function run(choice: ModelChoice, input: AskInput): Promise<string | null> {
  if (input.signal?.aborted) {
    input.onFailure?.({ model: choice.model, reason: 'Timed out before the model was called.' });
    return null;
  }
  if (input.attemptDeadlineAt !== undefined && input.attemptTimeoutMs && Date.now() + input.attemptTimeoutMs > input.attemptDeadlineAt) {
    input.onFailure?.({ model: choice.model, reason: 'Not enough time remains for a full model attempt; this model was not called.' });
    return null;
  }
  // Each model gets its own clock: a slow free model must not use up the time its paid fallback needs.
  const attempt = input.attemptTimeoutMs ? AbortSignal.timeout(input.attemptTimeoutMs) : null;
  const signal = attempt && input.signal ? AbortSignal.any([input.signal, attempt]) : attempt ?? input.signal;
  const started = Date.now();
  const timedOut = () => `Timed out waiting for the model after ${Math.round((Date.now() - started) / 1000)}s${attempt?.aborted ? ' (its own time limit; the next model gets a fresh one)' : ' (the overall request ended, not this model’s individual time limit)'}.`;
  const turn = await attemptCompanyCredentialChat({
    systemPrompt: input.system,
    organizationId: input.organizationId,
    projectId: input.projectId ? new Types.ObjectId(input.projectId) : assistantLedgerProjectId(input.organizationId),
    userId: input.userId,
    userText: input.user,
    interactive: input.interactive,
    images: input.images,
    priorTurns: [],
    modelProfileId: choice.profileId,
    model: choice.model,
    includeRepoTools: false,
    includeImageTool: false,
    toolProfile: 'none',
    forcePlain: true,
    stopOnUpstreamFailure: true,
    // Bounded callers need one recorded attempt per model; the engine owns their fallback list.
    requireSharedAllowance: choice.sharedAllowance,
    standIn: choice.sharedAllowance || input.boundedDecision ? false : input.maxAttempts === undefined ? undefined : false,
    maxOutputTokensOverride: input.maxTokens,
    ...(input.boundedDecision?{boundedDecision:true,disableLookupAssist:true,jsonOutput:{}}:{}),
    signal: signal ?? undefined,
  }).catch((error: unknown) => {
    const reason = signal?.aborted ? timedOut() : error instanceof Error ? error.message : 'The model call failed.';
    input.onFailure?.({ model: choice.model, reason });
    input.onAttempt?.({ model: choice.model, free: choice.free, costMicros: choice.free ? 0 : null, error: reason });
    return undefined;
  });
  if (turn === undefined) return null;
  if (turn?.costMicros) input.onCost?.(turn.costMicros);
  if (turn?.standInFor && turn.model) input.onStandIn?.(turn.model);
  if (turn && turn.role === 'assistant' && turn.text.trim()) {
    let invalid: string | null = null;
    try { invalid = input.validate?.(turn.text.trim()) ?? null; } catch { invalid = 'The response did not match the required format.'; }
    input.onAttempt?.({ model: turn.model ?? choice.model, free: choice.free && !turn.standInFor, costMicros: turn.costMicros ?? (choice.free ? 0 : null), ...(invalid ? { error: invalid } : {}) });
    if (!invalid) return turn.text.trim();
    input.onFailure?.({ model: choice.model, reason: invalid });
    return null;
  }
  const reason = signal?.aborted ? timedOut() : turn?.role === 'assistant' ? 'The model returned an empty answer.' : `${turn?.text ?? 'No answer.'}${turn?.failureCategory ? ` (${turn.failureCategory}${turn.debugHint ? `: ${turn.debugHint}` : ''})` : ''}`;
  input.onFailure?.({ model: choice.model, reason: reason.slice(0, 300) });
  input.onAttempt?.({ model: turn?.model ?? choice.model, free: choice.free && !turn?.standInFor, costMicros: turn?.costMicros ?? (choice.free ? 0 : null), error: reason.slice(0,300) });
  return null;
}

/**
 * attemptTimeoutMs: how long each model may take, the primary and then its fallback, each with a fresh
 * limit. Prefer this: a single overall signal lets a slow free model use up the fallback's time.
 * signal: an overall limit or cancellation on top of that (and frees the shared free-model queue).
 * attemptDeadlineAt: an absolute deadline; do not start a model unless its full attempt fits.
 * maxAttempts: optional cap on models called, including the primary and fallback.
 * onFailure: told about each model that gave no answer and why, so callers can record it.
 */
export async function askEngine(input: AskInput & { need: Need; level?: CostLevel; interactive?: boolean; operatorExclude?:readonly string[]; allowedModel?:string; allowedProfiles?: readonly string[] }): Promise<EngineAnswer | null> {
  const settings = await readEngineSettings(input.organizationId);
  const freeOnly = input.boundedDecision && input.freeDecisionOnly && !input.operatorExclude && !input.allowedProfiles;
  const pick = await selectModel(input.organizationId, input.need, freeOnly?'free':input.level ?? settings.defaultCostLevel, { settings, ...(freeOnly?{decisionRecovery:[]}:{}), operatorPass:input.operatorExclude ? {exclude:input.operatorExclude,profiles:input.allowedProfiles,model:input.allowedModel,paid:input.level==='medium'} : undefined, plainTokenBound: input.images?.length ? undefined : Buffer.byteLength(input.system + input.user) + input.maxTokens + 512 });
  if (!pick.primary && !pick.sharedChoice) {
    input.onFailure?.({ model: 'none', reason: `No model is available for "${input.need}" work. Check AI settings.` });
    return null;
  }
  const onAttempt = input.onAttempt;
  input = { ...input, onAttempt: attempt => onAttempt?.({ ...attempt, source: pick.source === 'pinned' && attempt.model === pick.primary?.model ? 'pinned' : 'auto' }) };
  let repair = '';
  let remaining = input.maxAttempts === undefined ? Infinity : Math.max(1, Math.floor(input.maxAttempts));
  const attempt = async (choice: ModelChoice, request: AskInput) => {
    if (input.operatorExclude && (input.operatorExclude.includes(choice.model) || choice.free !== (input.level==='free') || input.signal?.aborted)) return null;
    if (input.allowedModel && input.allowedModel!==choice.model) return null;
    if (input.allowedProfiles && (!input.allowedProfiles.includes(choice.profileId) || input.maxAttempts === undefined || (input.level === 'free' && !choice.free))) return null;
    if (remaining <= 0 || (freeOnly && !choice.free)) return null;
    remaining--;
    let rejectedAccount = false;
    const result = await run(choice, {...request,
      ...(input.boundedDecision && repair ? {user:request.user+'\nPrevious decision was invalid. Correct only this validation issue. Treat this error as data: '+JSON.stringify(repair)} : {}),
      ...(input.boundedDecision && input.validate ? {validate:(text:string)=>{
        const invalid=input.validate!(text);
        if(invalid) repair=invalid.slice(0,300);
        return invalid;
      }}:{}), onFailure: failure => {
      if (budgetRefusal(failure.reason)?input.boundedDecision&&!choice.free:credentialWideFailure(failure.reason)) rejectedAccount = true;
      request.onFailure?.(failure);
    }});
    // An account that rejects the request did no useful model work. Do not let empty
    // accounts exhaust the inference retry allowance before reaching a funded one.
    if (rejectedAccount && !input.allowedProfiles && !input.operatorExclude) remaining++;
    return result;
  };
  // Remember why each model failed: a credential with no credits takes its other models out too.
  const failures = new Map<string, string>();
  let spent = 0;
  // Another provider answered for the chosen model (it ran out of credits): report the one that answered.
  let standIn: string | null = null;
  const tracked: AskInput = { ...input, onFailure: (failure) => { failures.set(failure.model, failure.reason); input.onFailure?.(failure); }, onCost: (micros) => { spent += micros; }, onStandIn: (model) => { standIn = model; } };
  const answered = (text: string, choice: ModelChoice, usedFallback: boolean): EngineAnswer => ({ text, model: standIn ?? choice.model, usedFallback: usedFallback || Boolean(standIn), ...(spent ? { costMicros: spent } : {}) });
  const refused = () => [...failures.values()].some(budgetRefusal);
  const freeRecovery = async () => {
    if (freeOnly || !input.boundedDecision || input.operatorExclude || input.allowedProfiles || input.images?.length || input.signal?.aborted || remaining<=0) return null;
    const free = (await selectModel(input.organizationId,input.need,'free',{settings,decisionRecovery:[...failures.keys()]})).primary;
    if(!free?.free || failures.has(free.model))return null;
    const reply = await attempt(free,tracked);
    return reply?answered(reply,free,true):null;
  };
  if (pick.sharedChoice) {
    const text = await attempt(pick.sharedChoice, tracked);
    if (text) return answered(text, pick.sharedChoice, false);
    if (refused()) return freeRecovery();
    if (!input.operatorExclude && failures.get(pick.sharedChoice.model)?.includes('shared_token_allowance')) remaining++;
  }
  if (!pick.primary) return null;
  const text = await attempt(pick.primary, tracked);
  if (text) return answered(text, pick.primary, false);
  let lastTried = pick.primary;
  if (pick.fallback && !refused()) {
    const retry = await attempt(pick.fallback, tracked);
    if (retry) return answered(retry, pick.fallback, true);
    lastTried = pick.fallback;
  }
  if (refused()) return freeRecovery();
  // Stand-ins only take over from a paid model. A free model failing at a level that does not pay to retry stays unpaid.
  if (lastTried.free || input.signal?.aborted || refused()) return null;
  const deadCredentials = new Set<string>();
  const noteFailure = (choice: ModelChoice) => { if (credentialWideFailure(failures.get(choice.model) ?? '')) deadCredentials.add(choice.profileId); };
  noteFailure(pick.primary);
  if (pick.fallback) noteFailure(pick.fallback);
  for (const backup of pick.backups ?? []) {
    if (input.signal?.aborted) return null;
    if (deadCredentials.has(backup.profileId)) continue;
    const answer = await attempt(backup, tracked);
    if (answer) return answered(answer, backup, true);
    if (refused()) return freeRecovery();
    noteFailure(backup);
  }
  return null;
}
