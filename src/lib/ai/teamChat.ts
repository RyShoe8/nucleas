import { planningRequestExcerpt } from './orchestrator/repairBrief';
import type { AnswerEvidence } from '@/lib/ai/evidence';
import 'server-only';
import { randomUUID } from 'crypto';
import { Types } from 'mongoose';
import { getPipelineInferencePolicy } from '@/lib/ai/control/config';
import { readSettings, platformSettingsId } from '@/lib/ai/control/settings';
import { defaultPlatformAiSettings, platformAiSettingsSchema } from '@/lib/ai/settingsSchema';
import { attemptCompanyCredentialChat } from '@/lib/ai/companyChat';
import type { IdeInteractionMode, IdePlanDocument } from '@/lib/ide/idePlan';
import type { IdeChatStageCallback } from '@/lib/ide/ideChatStream';
import { withStage } from '@/lib/ide/ideChatStream';
import {
  orchestraStagePrompt,
  shouldForcePlainChat,
  toolProfileForOrchestraStage,
} from '@/lib/ide/planModePrompt';
import { parseNucleasPlan, recomposePlan } from '@/lib/ide/parseNucleasPlan';
import { plannedFiles, validatePlanStructure } from '@/lib/ide/planStructure';
import { automaticPlanSections, checkLineClaims, checkPlanClaims, counterexampleIssues, dataStoreIssues, driftedFromVerified, findContradictions, generatorIssues, groupReaders, lookupTargetIssues, quoteContexts, readerCoverageIssues, readersOfPlannedFiles, renderQuoteContexts, unaddressedReaders, withoutNoneClaims, type ClaimCheck, type ReaderGroup } from '@/lib/ai/repo/claimCheck';
import type { EvidencePack } from '@/lib/ai/repo/evidencePack';
import { parseReviewerGate } from '@/lib/ide/parseReviewerGate';
import { looksLikeProjectInternalQuery } from '@/lib/ai/tools/serverBrowseAssist';
import { gatherRepoAssistContext } from '@/lib/ai/tools/serverRepoAssist';
import { AiObjective, AiRun } from '@/lib/models/AiControl';
import { contextBudgetChars, listAvailableModels, outputBudgetTokens } from '@/lib/ai/engine/catalog';
import { readEngineSettings, selectModel, type CostLevel, type Need } from '@/lib/ai/engine/select';
import { executeInRemoteSandbox } from '@/lib/ai/executionWorkerClient';
import { gatewayFromModelProfile } from '@/lib/ai/rolePipeline/profiles';
import { getRepoSnapshot } from '@/lib/ai/repo/snapshot';
import { projectGuide } from '@/lib/ai/repo/projectGuide';
import { shortModel, type ProgressFn } from '@/lib/ai/progress';
import { checkNoChangeClaim, claimsNothingFound } from '@/lib/ai/repo/noChangeGuard';
import { planTemplateRequest } from '@/lib/ai/repo/planTemplate';
import { identifierTerms } from '@/lib/ai/repo/digSelect';
import { repoLookups } from '@/lib/ai/repo/jobLookups';
import { observedWindows, renderObservedPage } from '@/lib/ai/repo/observedPage';
import { evaluateDefinitionOfDone, formatDefinitionOfDone, type DodResult } from '@/lib/ai/definitionOfDone';
import { summarizeStageTools, type PipelineStage, type StageToolRecord } from '@/lib/ai/stageTools';
import { dedupeEvidenceReceipts, type RepositoryEvidenceReceipt } from '@/lib/ai/evidenceReceipts';
import {
  type TeamContextSummary,
  type TeamMessageRole,
} from '@/lib/ai/teamWorkspace';

/** How the builder should work in its disposable repository (it can run git, node and npm). */
export const BUILD_METHOD = [
  'How to work: first read the project instructions (CLAUDE.md, AGENTS.md, README) if present.',
  'Find code with run_command ["git","grep","-n","<text>"] instead of guessing paths; read the files you will change and their callers before editing.',
  'Follow the existing patterns, naming and style; keep the change minimal and focused on the plan.',
  'Verify with the project\'s own scripts from package.json (typecheck, lint, tests) and fix what you broke; report anything you could not verify.',
].join(' ');

export type TeamChatTurn = {
  requestId: string;
  role: TeamMessageRole;
  text: string;
  failureCategory?: string;
  /** Compact safe diagnostic for status turns (no secrets). */
  debugHint?: string;
  runId?: string;
  /** Settled cost when known; null when usage unknown after a paid run. */
  costMicros?: number | null;
  /** Admission reservation amount for honest reserved-cost UI. */
  reservedMicros?: number | null;
  noProviderFee?: boolean;
  artifacts?: { kind: 'image'; assetId: string; name: string; url: string }[];
  toolsUsed?: string[];
  /** Pages and images the tools found while answering. */
  evidence?: AnswerEvidence;
  /** The model that actually served this stage (after any automatic switch). */
  model?: string;
  /** Set when another model answered after an account refusal or a safe timeout recovery. */
  standInFor?: string;
  /** This answer came from the tool-less compact retry after an upstream error. */
  compactRecovery?: boolean;
  /** Tools each stage called during the whole run, for spotting a model that never looked at the code. */
  stageTools?: StageToolRecord[];
  /** Exact repository excerpts used to ground this answer, identified by revision and digest. */
  evidenceReceipts?: RepositoryEvidenceReceipt[];
  plan?: IdePlanDocument;
};

type StageBinding = { profileId: string; model: string };

/** The provider turned the request away because of the account, not the request (401/402/403). */
function providerRefused(turn: TeamChatTurn): boolean {
  return turn.failureCategory === 'credentials' || /httpStatus=(401|402|403)\b/.test(turn.debugHint ?? '');
}

/** A different model may still work when one deployment times out, rate-limits, or returns 5xx. */
function retryableProviderFailure(turn: TeamChatTurn): boolean {
  if (turn.role !== 'status') return false;
  return (
    providerRefused(turn) ||
    turn.failureCategory === 'rate_limit' ||
    turn.failureCategory === 'unavailable' ||
    /httpStatus=(429|5\d\d)\b|kind=(timeout|transport)\b/.test(turn.debugHint ?? '')
  );
}

/** A bare LiteLLM 500 can be caused by context/tool payloads or by the deployment itself. */
function shouldTryCompactRecovery(turn: TeamChatTurn): boolean {
  if (turn.role !== 'status' || !/httpStatus=500\b/.test(turn.debugHint ?? '')) return false;
  // A known routing/configuration rejection cannot be repaired by shrinking the request.
  return !/(model (?:not found|not loaded|does not exist)|unknown model|invalid model)/i.test(
    `${turn.text} ${turn.debugHint ?? ''}`
  );
}

/** What kind of work the request is: building, planning or repo questions are code; the rest is research. */
function workNeedFor(interactionMode: IdeInteractionMode, userText: string): Need {
  if (interactionMode !== 'chat' || looksLikeProjectInternalQuery(userText)) return 'code';
  return 'research';
}

/** The new plan checks are aids: if one throws, the pipeline carries on without it instead of failing the request. */
function safely<T>(fn: () => T, fallback: T): T {
  try {
    return fn();
  } catch {
    return fallback;
  }
}

function binding(choice: { profileId: string; model: string } | null): StageBinding | null {
  return choice ? { profileId: choice.profileId, model: choice.model } : null;
}

function mergeTurnCosts(turns: TeamChatTurn[]): {
  costMicros: number | null;
  reservedMicros: number;
  noProviderFee: boolean;
  toolsUsed: string[];
  artifacts: NonNullable<TeamChatTurn['artifacts']>;
  evidenceReceipts: RepositoryEvidenceReceipt[];
} {
  let costMicros: number | null = 0;
  let reservedMicros = 0;
  let noProviderFee = true;
  const toolsUsed: string[] = [];
  const artifacts: NonNullable<TeamChatTurn['artifacts']> = [];
  const evidenceReceipts: RepositoryEvidenceReceipt[] = [];
  for (const turn of turns) {
    if (costMicros != null) {
      if (turn.costMicros == null) costMicros = null;
      else costMicros += turn.costMicros;
    }
    reservedMicros += turn.reservedMicros ?? 0;
    noProviderFee = Boolean(noProviderFee && turn.noProviderFee);
    for (const tool of turn.toolsUsed ?? []) {
      if (!toolsUsed.includes(tool)) toolsUsed.push(tool);
    }
    artifacts.push(...(turn.artifacts ?? []));
    evidenceReceipts.push(...(turn.evidenceReceipts ?? []));
  }
  return { costMicros, reservedMicros, noProviderFee, toolsUsed, artifacts, evidenceReceipts: dedupeEvidenceReceipts(evidenceReceipts) };
}

async function recentActivityCounts(organizationId: string, projectId: Types.ObjectId) {
  const scope = { organizationId, projectId };
  const [objectives, runs] = await Promise.all([
    AiObjective.find(scope).select('_id').sort({ createdAt: -1 }).limit(26).maxTimeMS(3000).lean(),
    AiRun.find(scope).select('_id').sort({ createdAt: -1 }).limit(26).maxTimeMS(3000).lean(),
  ]);
  return {
    recentObjectiveCount: Math.min(objectives.length, 25),
    recentRunCount: Math.min(runs.length, 25),
  };
}

function unavailableContext(
  projectName: string,
  reason: string,
  settings: { remoteEnabled: boolean; planningEnabled: boolean },
  counts: { recentObjectiveCount: number; recentRunCount: number }
): TeamContextSummary {
  return {
    projectName,
    inferenceReady: false,
    remoteEnabled: settings.remoteEnabled,
    planningEnabled: settings.planningEnabled,
    unavailableReason: reason,
    included: [
      `Project name: ${projectName}`,
      'Recent private thread turns (when available)',
      `Recent objectives in project: ${counts.recentObjectiveCount}${counts.recentObjectiveCount >= 25 ? '+' : ''}`,
      `Recent AI runs in project: ${counts.recentRunCount}${counts.recentRunCount >= 25 ? '+' : ''}`,
    ],
    ...counts,
  };
}

function statusTurn(
  text: string,
  failureCategory: string,
  runId?: string,
  cost?: { costMicros?: number | null; reservedMicros?: number | null; noProviderFee?: boolean }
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
  };
}

async function buildTeamContextSummary(
  projectName: string,
  organizationId: string,
  projectId: Types.ObjectId
): Promise<TeamContextSummary> {
  const counts = await recentActivityCounts(organizationId, projectId).catch(() => ({
    recentObjectiveCount: 0,
    recentRunCount: 0,
  }));
  const platform = await readSettings(platformSettingsId);
  const parsed = platformAiSettingsSchema.safeParse(platform.value);
  const settings = parsed.success ? parsed.data : defaultPlatformAiSettings;
  if (!parsed.success) {
    return unavailableContext(
      projectName,
      'Platform AI settings are incomplete or inconsistent.',
      { remoteEnabled: false, planningEnabled: false },
      counts
    );
  }
  if (!settings.remoteEnabled) {
    return unavailableContext(
      projectName,
      'Remote inference connection is disabled in platform AI settings.',
      settings,
      counts
    );
  }
  if (!settings.dispatchEnabled) {
    return unavailableContext(
      projectName,
      'Queued AI processing is paused. Enable processing in Admin → AI Settings before team chat can call the model.',
      settings,
      counts
    );
  }
  try {
    await getPipelineInferencePolicy(organizationId, String(projectId), undefined, {
      requirePositiveReservation: false,
    });
  } catch {
    return unavailableContext(
      projectName,
      'Budget or reservation limits prevent AI inference. Check Admin → AI Settings and project budgets.',
      settings,
      counts
    );
  }
  return {
    projectName,
    inferenceReady: true,
    remoteEnabled: settings.remoteEnabled,
    planningEnabled: settings.planningEnabled,
    unavailableReason: null,
    included: [
      `Project name: ${projectName}`,
      'Models chosen by the AI engine at the selected cost level',
      'Recent private thread turns (when available)',
      `Recent objectives in project: ${counts.recentObjectiveCount}${counts.recentObjectiveCount >= 25 ? '+' : ''}`,
      `Recent AI runs in project: ${counts.recentRunCount}${counts.recentRunCount >= 25 ? '+' : ''}`,
      'Tools: web_search, image_search, web_fetch, optional browser_navigate, image_generate when supported',
    ],
    ...counts,
  };
}

/**
 * Distill planner output for downstream worker and reviewer stages.
 * Offloads context by stripping redundant JSON fences and structuring
 * ordered verification jobs, preventing context explosion on local models.
 */
export function distillPlannerBriefing(
  plannerText: string,
  interactionMode: IdeInteractionMode
): string {
  if (interactionMode === 'plan') {
    const parsed = parseNucleasPlan(plannerText);
    if (parsed) {
      const { plan, displayText } = parsed;
      const stepLines = plan.steps.map((step, idx) => `${idx + 1}. ${step}`).join('\n');
      const cleanDetails =
        displayText && displayText !== plan.summary ? displayText.slice(0, 8000).trim() : '';
      return [
        `Plan Goal: ${plan.title}`,
        `Summary: ${plan.summary}`,
        `\nVerification Jobs / Plan Steps to Ground with Repo Tools:\n${stepLines}`,
        cleanDetails ? `\nKey Architectural Details:\n${cleanDetails}` : '',
      ]
        .filter(Boolean)
        .join('\n')
        .trim();
    }
  }

  // Fallback for non-plan or unparsed output: strip excessive fences and trim
  return plannerText.replace(/```nucleas-plan\s*[\s\S]*?```/gi, '').trim().slice(0, 8000);
}

/** Preserve accepted repository work when a small planner misses only the plan-envelope format. */
export function planFromVerifiedFallback(userText: string, plannerText: string, workerText: string): IdePlanDocument {
  const request = userText.trim().replace(/\s+/g, ' ').slice(0, 1800);
  const paths = [...new Set(workerText.match(/(?:[A-Za-z0-9_.@-]+\/)+[A-Za-z0-9_.@-]+\.(?:[cm]?[jt]sx?|json|ya?ml|py|rb|go|rs|java|md)/g) ?? [])].slice(0, 8);
  const titleBase = request.split(/[.!?](?:\s|$)/)[0]?.trim() || 'Implement the requested repository change';
  const steps = [
    paths.length
      ? `Update the verified implementation locations: ${paths.join(', ')}.`
      : 'Update the repository implementation identified by the verified Worker investigation.',
    `Apply the requested behavior exactly: ${request.slice(0, 500)}`,
    'Run the focused project checks for the affected code and confirm the old behavior no longer appears.',
  ];
  const title = titleBase.slice(0, 200);
  const summary = request.slice(0, 2000) || title;
  return {
    title,
    summary,
    steps,
    markdown: [
      `# ${title}`,
      summary,
      steps.map((step, index) => `${index + 1}. ${step}`).join('\n'),
      '## Repository-grounded findings',
      workerText.trim().slice(0, 12_000),
      plannerText.trim() ? `## Planner notes\n\n${plannerText.trim().slice(0, 6000)}` : '',
    ].filter(Boolean).join('\n\n').slice(0, 24_000),
    status: 'ready_for_review',
  };
}

/** Keep only unmistakably low-risk conversational turns out of the premium orchestration loop. */
export function isTrivialTeamChatRequest(text: string, mode: IdeInteractionMode): boolean {
  if (mode !== 'chat') return false;
  const normalized = text.trim().replace(/\s+/g, ' ');
  if (!normalized || normalized.length > 160) return false;
  return /^(?:hi|hello|hey|thanks|thank you|got it|okay|ok|sounds good|good morning|good afternoon|good evening)[.!?]*$/i.test(
    normalized
  );
}

/** Orchestrated IDE chat: trivial turns answered directly; otherwise Planner → Worker → Reviewer on engine-chosen models. */
export async function attemptOrchestratedIdeReply(input: {
  projectName: string;
  organizationId: string;
  projectId: Types.ObjectId;
  userId: string;
  userText: string;
  priorTurns: { role: TeamMessageRole; text: string }[];
  /** Optional project task rules injected into the system prompt (IDE). */
  ruleTexts?: string[];
  interactionMode?: IdeInteractionMode;
  /** Cost level for model selection; defaults to the organization's default level. */
  level?: CostLevel;
  /** Extra context from the caller, e.g. the company's recent changes. */
  contextBlock?: string;
  /** Live progress lines for the person waiting. */
  onProgress?: ProgressFn;
  /** When aborted (e.g. client Stop), cancels the gateway fetch and releases the dispatch lock. */
  signal?: AbortSignal;
  onStage?: IdeChatStageCallback;
  /**
   * Wall-clock budget for the whole pipeline. Slow free models can make a plan take longer than the
   * hosting function is allowed to run, which the person sees as a dropped connection. With a budget,
   * optional rounds are skipped when time is short and a checked-but-unreviewed plan is published
   * instead of nothing.
   */
  budgetMs?: number;
  /** The page the request names, opened read-only with the company's admin account (or why it could not be). */
  observedPage?: { url: string; title: string | null; text: string } | { failure: string };
}): Promise<TeamChatTurn> {
  const startedAt = Date.now();
  const budgetMs = input.budgetMs ?? Infinity;
  const remaining = () => budgetMs - (Date.now() - startedAt);
  const deadline = Number.isFinite(budgetMs) ? new AbortController() : null;
  if (deadline) setTimeout(() => deadline.abort(), Math.max(0, budgetMs)).unref?.();
  const stageSignal = deadline ? (input.signal ? AbortSignal.any([input.signal, deadline.signal]) : deadline.signal) : input.signal;
  const outOfTime = () => Boolean(deadline?.signal.aborted && !input.signal?.aborted);
  const context = await buildTeamContextSummary(input.projectName, input.organizationId, input.projectId);
  if (!context.inferenceReady) {
    return statusTurn(context.unavailableReason ?? 'Inference is unavailable.', 'unavailable');
  }

  // Models come from the AI engine: planner and reviewer by the level's price ceiling, the worker by
  // what this tab does (code, research or writing).
  const interactionMode = input.interactionMode ?? 'chat';
  const [models, settings] = await Promise.all([listAvailableModels(), readEngineSettings(input.organizationId)]);
  const level = input.level ?? settings.defaultCostLevel;
  const recoveryAllowed = (model: (typeof models)[number]) => model.free ||
    (level !== 'free' && (settings.priceCeilings[level] === null || (model.blendedPricePer1M ?? Infinity) <= settings.priceCeilings[level]!));
  const [plannerPick, workerPick, reviewerPick] = await Promise.all(
    (['plan', workNeedFor(interactionMode, input.userText), 'review'] as Need[]).map((need) =>
      selectModel(input.organizationId, need, level, { models, settings })
    )
  );
  const plannerBinding = binding(plannerPick.primary);
  const workerBinding = binding(workerPick.primary);
  const workerFallback = binding(workerPick.fallback);
  let reviewerBinding = binding(reviewerPick.primary);
  // The Critic should not be the model that wrote the plan: a model rarely finds its own blind spots.
  if (interactionMode === 'plan' && reviewerBinding && plannerBinding && reviewerBinding.profileId === plannerBinding.profileId && reviewerBinding.model === plannerBinding.model) {
    const others = models.filter((m) => !(m.profileId === plannerBinding.profileId && m.model === plannerBinding.model));
    const alternative = await selectModel(input.organizationId, 'review', level, { models: others, settings }).catch(() => null);
    const alt = binding(alternative?.primary ?? null);
    if (alt && (alt.profileId !== plannerBinding.profileId || alt.model !== plannerBinding.model)) reviewerBinding = alt;
  }

  if (!plannerBinding || !workerBinding) {
    return statusTurn('No AI model is available. Add an AI credential in Admin → AI, then retry.', 'configuration');
  }

  if (isTrivialTeamChatRequest(input.userText, interactionMode)) {
    return withStage(input.onStage, 'worker', () =>
      attemptCompanyCredentialChat({
        systemPrompt: [
          `You are the Nucleas assistant for the project "${input.projectName}".`,
          'Answer this simple conversational turn directly and briefly. Do not claim to have inspected repositories, used tools, or changed project data.',
        ].join(' '),
        organizationId: input.organizationId,
        projectId: input.projectId,
        userId: input.userId,
        userText: input.userText,
        priorTurns: input.priorTurns.slice(-6),
        modelProfileId: workerBinding.profileId,
        model: workerBinding.model,
        includeImageTool: false,
        includeRepoTools: false,
        toolProfile: 'none',
        forcePlain: true,
        stopOnUpstreamFailure: true,
        signal: input.signal,
      })
    );
  }

  let repoContextBlock: string | undefined;
  let repoEvidenceReceipts: RepositoryEvidenceReceipt[] = [];
  /** Facts traced from the code before any model runs (data path, quotable lines, other readers). */
  let evidencePack: EvidencePack | undefined;
  let observedBlock = '';
  let observedWindowText = '';
  // Plan and Build are repository workflows even when the user's wording does not explicitly say
  // "codebase" or "repository" (for example, "remove OpenHV from the OpenRA listing"). Always
  // prepare bounded evidence so tool-free recovery can remain grounded.
  if (interactionMode !== 'chat' || looksLikeProjectInternalQuery(input.userText)) {
    try {
      const plannerModel = models.find((model) => model.profileId === plannerBinding.profileId && model.model === plannerBinding.model);
      const plannerContextTokens = plannerModel?.contextTokens ?? (plannerPick.primary?.free ? 16_000 : 64_000);
      const plannerOutputTokens = outputBudgetTokens(plannerContextTokens, interactionMode === 'plan' || interactionMode === 'build' ? 8_192 : 4_096);
      const plannerPromptChars = contextBudgetChars(plannerContextTokens, plannerOutputTokens);
      // Repository evidence gets at most 55% of the prompt. The rest belongs to instructions,
      // history, task rules and protocol/tool schemas. Small local windows therefore get a much
      // smaller deterministic dig without spending model tokens on summarization.
      const repoBudgetChars = Math.max(4_000, Math.min(16_000, Math.floor(plannerPromptChars * 0.55)));
      const dig = await gatherRepoAssistContext({
        organizationId: input.organizationId,
        projectId: input.projectId,
        userText: input.userText,
        maxContextChars: repoBudgetChars,
        maxFiles: Math.max(2, Math.min(8, Math.floor(repoBudgetChars / 2_000))),
      });
      if (!dig.ok && dig.okReads === 0) {
        return statusTurn(
          dig.note ||
            'Repository is unavailable for this project. Bind a GitHub repository or connect the GitHub App, then retry.',
          'unavailable'
        );
      }
      if (dig.okReads === 0 && !dig.evidenceBlock.trim()) {
        return statusTurn(
          `Could not read repository files (${dig.note}). Bind GitHub or reconnect the GitHub App, then retry.`,
          'unavailable'
        );
      }
      const block = (dig.evidenceBlock || dig.contextBlock).trim();
      if (block) repoContextBlock = block.slice(0, repoBudgetChars);
      repoEvidenceReceipts = dig.evidenceReceipts ?? [];
      evidencePack = dig.evidencePack;
      if (input.observedPage && 'text' in input.observedPage) {
        const seen = input.observedPage;
        const found = observedWindows(seen.text, evidencePack?.terms ?? identifierTerms(input.userText));
        observedBlock = renderObservedPage({ url: seen.url, title: seen.title, ...found });
        observedWindowText = found.matches ? found.windows : '';
        repoContextBlock = [repoContextBlock ?? '', observedBlock].filter(Boolean).join('\n\n');
        input.onProgress?.(found.matches ? `The live page shows ${found.matches} line${found.matches === 1 ? '' : 's'} mentioning the request` : 'Opened the live page; it does not mention the request\u2019s names');
      } else if (input.observedPage) {
        input.onProgress?.(`Could not open the live page: ${input.observedPage.failure}`);
      }
    } catch {
      return statusTurn(
        'Repository dig failed before orchestra could start. Check GitHub bind/App connection and retry.',
        'unavailable'
      );
    }
  }

  const ruleBlock =
    input.ruleTexts && input.ruleTexts.length > 0
      ? ['Project task rules you must follow:', ...input.ruleTexts.map((rule, index) => `${index + 1}. ${rule}`)].join(
          '\n'
        )
      : null;

  // Code work follows the project's own conventions: its instruction files, scripts and layout.
  const codeWork = interactionMode !== 'chat' || looksLikeProjectInternalQuery(input.userText);
  if (codeWork) input.onProgress?.('Loading the repository');
  const snapshot = codeWork ? await getRepoSnapshot(input.organizationId, input.projectId).catch(() => null) : null;
  const guide = snapshot?.ok ? projectGuide(snapshot.snapshot) : '';

  const sharedContext = [
    `You are the Nucleas assistant for the project "${input.projectName}": you plan, research, write and code for the team.`,
    `This project has about ${context.recentObjectiveCount} recent objectives and ${context.recentRunCount} recent AI runs recorded in Nucleas.`,
    'Do not claim to have changed project data or completed tasks outside this chat.',
    'If you lack information or tools, say what is missing instead of inventing project or web facts.',
    ...(ruleBlock ? [ruleBlock] : []),
    ...(guide ? [`\n\n# Project guide (follow these conventions; use the listed scripts to verify)\n${guide}`] : []),
    ...(input.contextBlock ? [`\n\n# Background for this company (activity history and rejected plans). This is context only: it is never evidence that anything is wrong or fixed. Evidence comes only from code you read this run.\n${input.contextBlock}`] : []),
  ]
    .filter(Boolean)
    .join(' ');

  const TIMEOUT_TEXT = 'Nucleas ran out of time before this stage finished (the free models were slow). Try again, or use a faster cost level.';
  async function runStage(args: Parameters<typeof runStageOnce>[0]): Promise<TeamChatTurn> {
    const turn = await runStageOnce(args);
    return turn.role !== 'assistant' && outOfTime() ? statusTurn(TIMEOUT_TEXT, 'timeout') : turn;
  }

  async function runStageOnce(args: {
    stage: 'planner' | 'worker' | 'reviewer';
    binding: { profileId: string; model: string };
    userText: string;
    priorTurns: { role: TeamMessageRole; text: string }[];
    maxOutputTokens?: number;
    repair?: boolean;
  }): Promise<TeamChatTurn> {
    if (input.signal?.aborted) {
      return statusTurn('The chat request was cancelled before completion.', 'cancelled');
    }
    if (outOfTime()) return statusTurn(TIMEOUT_TEXT, 'timeout');
    const toolProfile = args.repair ? 'none' : toolProfileForOrchestraStage(args.stage, interactionMode);
    const allowTools = toolProfile !== 'none';
    const systemPrompt = [
      sharedContext,
      `Pipeline stage: ${args.stage}.`,
      orchestraStagePrompt(args.stage, interactionMode),
      args.repair ? 'Repair the requested plan using the supplied request, conversation and verified repository evidence. Do not restart an introductory conversation or ask the user to repeat information already supplied. Preserve unresolved facts as explicitly unverified; never invent evidence to fill the schema.' : '',
      allowTools
        ? 'You may call provided tools. Never claim browse, repo, or image results without tool output. If a tool fails, say so from the error—do not invent results.'
        : 'Do not call tools in this turn.',
      allowTools && toolProfile === 'full'
        ? 'Prefer repo_search/repo_read for this codebase; web_search/web_fetch only for external facts; browser_navigate only when fetch is thin.'
        : allowTools
          ? 'Use repo_search/repo_read to inspect the bound repository.'
          : '',
    ]
      .filter(Boolean)
      .join(' ');

    const announce = (binding: StageBinding) => {
      const model = shortModel(binding.model);
      input.onProgress?.(
        args.stage === 'planner'
          ? interactionMode === 'plan' ? `Planning the change with ${model}` : `Investigating with ${model}`
          : args.stage === 'worker'
            ? interactionMode === 'plan' ? `Checking the plan against the code with ${model}` : `Working on it with ${model}`
            : `Reviewing with ${model}`
      );
    };
    const exec = (binding: StageBinding, compact = false) =>
      withStage(input.onStage, args.stage, () =>
      attemptCompanyCredentialChat({
        onProgress: input.onProgress,
        systemPrompt: compact
          ? `${systemPrompt} Compact recovery: answer from the supplied repository evidence without calling tools. Keep the response concise while preserving the required plan or review format.`
          : systemPrompt,
        organizationId: input.organizationId,
        projectId: input.projectId,
        userId: input.userId,
        userText: args.userText,
        priorTurns: compact ? [] : args.priorTurns,
        modelProfileId: binding.profileId,
        model: binding.model,
        includeImageTool: !compact && toolProfile === 'full',
        includeRepoTools: !compact && toolProfile !== 'none',
        toolProfile: compact ? 'none' : toolProfile,
        forcePlain: compact || toolProfile === 'none' || shouldForcePlainChat(interactionMode),
        forceToolLoop: !compact && toolProfile !== 'none',
        stopOnUpstreamFailure: true,
        standIn: false, // This stage owns retries so it preserves the task, cost level and attempt accounting.
        // Give the deterministic server-side excerpts to both investigation stages. Previously the
        // Planner saw them but the Worker only received the Planner's prose, which could collapse
        // real code evidence back into speculative path lists.
        repoContextBlock: args.stage !== 'reviewer'
          ? compact ? repoContextBlock?.slice(0, 3_500) : repoContextBlock
          : undefined,
        maxOutputTokensOverride:
          args.maxOutputTokens
            ? args.maxOutputTokens
            : compact
            ? 1536
            : args.stage === 'planner'
            ? interactionMode === 'plan' || interactionMode === 'build'
              ? 8192
              : undefined
            : interactionMode === 'plan'
              ? 2048
              : interactionMode === 'build'
                ? 4096
                : undefined,
        signal: stageSignal,
      })
    );

    const attemptBinding = async (candidate: StageBinding) => {
      let candidateTurn = await exec(candidate);
      if (shouldTryCompactRecovery(candidateTurn)) {
        input.onProgress?.(`${shortModel(candidate.model)} returned an internal error; retrying with compact context and no tools`);
        const compactTurn = await exec(candidate, true);
        candidateTurn = compactTurn.role === 'assistant'
          ? Object.assign(compactTurn, { compactRecovery: true })
          : {
              ...compactTurn,
              text: `${compactTurn.text}\n\nThe same deployment also failed with a minimal 1,536-token response budget, compact repository evidence, and no tool schemas. This is an upstream model/deployment failure rather than an oversized Nucleas request.`,
            };
      }
      return candidateTurn;
    };

    announce(args.binding);
    const withModel = (candidate: TeamChatTurn, served: StageBinding): TeamChatTurn => (candidate.role === 'assistant' ? Object.assign(candidate, { model: candidate.model ?? served.model }) : candidate);
    let served = args.binding;
    let turn = withModel(await attemptBinding(served), served);
    const attempts = [turn];
    const tried = new Set([`${served.profileId}:${served.model}`]);
    const refusedProfiles = new Set<string>();
    const need: Need = args.stage === 'planner' ? 'plan' : args.stage === 'reviewer' ? 'review' : workNeedFor(interactionMode, input.userText);
    while (retryableProviderFailure(turn) && !outOfTime() && !input.signal?.aborted) {
      if (turn.failureCategory === 'budget_exhausted' || /AI budget cannot reserve|AI admission failed/i.test(turn.text)) break;
      if (providerRefused(turn)) refusedProfiles.add(served.profileId);
      const fresh = await listAvailableModels({force: /httpStatus=5\d\d\b/.test(turn.debugHint ?? '')}).catch(() => null);
      const candidates = fresh?.filter(model => recoveryAllowed(model) && !refusedProfiles.has(model.profileId) && !tried.has(`${model.profileId}:${model.model}`));
      const next = candidates ? binding((await selectModel(input.organizationId, need, level, {models:candidates, settings})).primary) : null;
      if (!next || refusedProfiles.has(next.profileId) || tried.has(`${next.profileId}:${next.model}`)) break;
      tried.add(`${next.profileId}:${next.model}`);
      input.onProgress?.(`${shortModel(served.model)} did not complete; switching to ${shortModel(next.model)}`);
      served = next;
      announce(next);
      turn = withModel(await attemptBinding(next), next);
      attempts.push(turn);
    }
    if (turn.role === 'assistant' && args.stage !== 'reviewer' && repoEvidenceReceipts.length) {
      turn.evidenceReceipts = dedupeEvidenceReceipts([...(turn.evidenceReceipts ?? []), ...repoEvidenceReceipts]);
    }
    return attempts.length > 1 ? {...turn, ...mergeTurnCosts(attempts)} : turn;
  }

  if (input.signal?.aborted) {
    return statusTurn('The chat request was cancelled before completion.', 'cancelled');
  }

  let plannerTurn = await runStage({
    stage: 'planner',
    binding: plannerBinding,
    userText: input.userText,
    priorTurns: input.priorTurns,
  });
  if (plannerTurn.role !== 'assistant') return plannerTurn;

  const stageLog: StageToolRecord[] = [];
  const logStage = (stage: PipelineStage, turn: TeamChatTurn, fallbackModel?: string) => {
    if (turn.role !== 'assistant') return;
    stageLog.push({ stage, model: shortModel(turn.model ?? fallbackModel ?? 'unknown'), toolsUsed: [...(turn.toolsUsed ?? [])], ...(turn.compactRecovery ? { compact: true } : {}) });
  };
  logStage('planner', plannerTurn, plannerBinding?.model);

  // ---- Plan mode: check the plan against the repository before spending the Worker and Critic on it ----
  const planFiles = snapshot?.ok ? snapshot.snapshot.files : null;
  const planScope = { scope: evidencePack?.scope, pageFile: evidencePack?.page?.file };
  const assessPlan = (text: string) => {
    const parsed = parseNucleasPlan(text);
    const none = { structure: [] as string[], unaddressed: [] as ReaderGroup[], extra: [] as string[], hard: [] as string[], contexts: [] as ReturnType<typeof quoteContexts>, claim: null as ClaimCheck | null };
    if (!parsed) return { parsed: null, ...none, issues: ['The response did not contain a valid nucleas-plan JSON block. Return the complete plan as one fenced JSON block tagged nucleas-plan.'] };
    const structure = safely(() => validatePlanStructure(parsed.plan, { hasKnownPath: Boolean(evidencePack?.chains.length) }), [] as string[]);
    // Text left over from the fill-in form is not a plan.
    const prose = [parsed.plan.title, parsed.plan.summary, ...parsed.plan.steps, parsed.plan.structured?.symptom, parsed.plan.structured?.walkthrough, parsed.plan.structured?.expectedResult].filter(Boolean).join('\n');
    if (/<[a-z][a-z ,'/-]{4,}>/.test(prose)) structure.push('The plan still contains unfilled <...> placeholders from the form; replace every one with real content from the code.');
    const claim = planFiles ? safely(() => checkPlanClaims(planFiles, parsed.plan, planScope), null as ClaimCheck | null) : null;
    // Every other reader of the files to be changed must be answered for, not waved away.
    const unaddressed = planFiles
      ? safely(() => unaddressedReaders(groupReaders(readersOfPlannedFiles(planFiles, plannedFiles(parsed.plan), { ...planScope, pageRoute: evidencePack?.page?.route })), parsed.plan), [] as ReaderGroup[])
      : [];
    // Claims the plan makes about the code that the code contradicts: wrong line numbers, steps that undo each
    // other, and stored data it never considered.
    // Wrong line claims and contradictions cannot be approved as they stand; the rest is reported honestly.
    const hard = [
      ...(planFiles ? safely(() => checkLineClaims(planFiles, parsed.plan), [] as string[]) : []),
      ...(planFiles ? safely(() => findContradictions(planFiles, parsed.plan), [] as string[]) : []),
      ...safely(() => lookupTargetIssues(evidencePack, parsed.plan), [] as string[]),
    ];
    const extra = [
      ...hard,
      ...(planFiles && claim ? safely(() => counterexampleIssues(planFiles, claim, parsed.plan), [] as string[]) : []),
      ...safely(() => dataStoreIssues(evidencePack?.unverified ?? [], parsed.plan), [] as string[]),
      ...(planFiles ? safely(() => generatorIssues(planFiles, parsed.plan), [] as string[]) : []),
    ];
    const contexts = planFiles && claim ? safely(() => quoteContexts(planFiles, claim), [] as ReturnType<typeof quoteContexts>) : [];
    return { parsed, structure, unaddressed, extra, hard, contexts, issues: [...structure, ...(claim?.issues ?? []), ...extra, ...readerCoverageIssues(unaddressed)], claim };
  };
  const plannerAttempts: TeamChatTurn[] = [];
  const triedPlanners = new Set([plannerBinding.model, plannerTurn.model ?? plannerBinding.model]);
  let correctionRounds = 0;
  let correctionSkipped = false;
  let driftNote = '';
  let planAssessment: ReturnType<typeof assessPlan> | null = null;
  if (interactionMode === 'plan') {
    planAssessment = assessPlan(plannerTurn.text);
    // Up to two targeted correction rounds, only for problems the code can prove; whatever remains is reported.
    for (let round = 0; round < 2 && planAssessment.issues.length && !input.signal?.aborted; round += 1) {
      // Fixing the plan is worth more than reviewing it, so it gets the time before the Worker and Critic do.
      if (remaining() <= 60_000) { correctionSkipped = true; break; }
      // Repair once, then ask another planning-capable model within the same cost policy.
      // The code worker is not necessarily qualified to produce the planning contract.
      let fixer = plannerBinding;
      if (round >= 1) {
        const candidates = models.filter(model => recoveryAllowed(model) && !triedPlanners.has(model.model));
        const alternative = candidates.length ? await selectModel(input.organizationId, 'plan', level, {models: candidates, settings}).catch(() => null) : null;
        const next = binding(alternative?.primary ?? null);
        if (!next || triedPlanners.has(next.model)) break;
        fixer = next;
      }
      triedPlanners.add(fixer.model);
      input.onProgress?.(`Checked the plan against the repository: sending ${planAssessment.issues.length} problem${planAssessment.issues.length === 1 ? '' : 's'} back to ${shortModel(fixer.model)}${round ? ' (second round)' : ''}`);
      correctionRounds += 1;
      // A reply with no plan at all gets a fill-in-the-blanks form with the traced facts pre-filled;
      // a plan with specific problems gets those problems back, with the code around what it quoted.
      const retry = await runStage({
        stage: 'planner',
        binding: fixer,
        userText: !planAssessment.parsed ? planTemplateRequest(input.userText, evidencePack ?? null) : [
          input.userText, '',
          'Your previous plan was rejected by automatic checks against the repository. Return the complete plan again as one nucleas-plan JSON block, fixing exactly these problems:',
          ...planAssessment.issues.map((issue) => `- ${issue}`),
          ...(planAssessment.claim?.verified.length ? ['', 'Facts already verified against the repository. Keep this diagnosis and fix the problems above around it; change the files or the cause only if you can quote code that contradicts it:', ...planAssessment.claim.verified.slice(0, 3).map((v) => `- ${v.evidence.file}:${v.foundLine}: ${v.evidence.quote.slice(0, 120)}`), ...(planAssessment.parsed ? [`- files to change: ${plannedFiles(planAssessment.parsed.plan).slice(0, 4).join(', ')}`] : [])] : []),
          ...(planAssessment.contexts.length ? ['', 'The code around each line you quoted. Say which entry, function or list each quote belongs to, and correct any claim these lines contradict:', renderQuoteContexts(planAssessment.contexts.slice(0, 3))] : []),
          '', 'Previous plan:', plannerTurn.text.slice(0, 5000),
        ].join('\n'),
        // Follow-ups such as "fix that" depend on this history; never erase it on repair.
        priorTurns: input.priorTurns.slice(-8).map(turn => ({...turn, text: turn.text.slice(0, 2000)})),
        maxOutputTokens: 4096,
        repair: true,
      });
      triedPlanners.add(retry.model ?? fixer.model);
      if (retry.role !== 'assistant') { plannerAttempts.push(retry); break; }
      const revised = assessPlan(retry.text);
      // A revision that drops a verified diagnosis for unrelated files is escaping the complaint: keep the earlier plan.
      if (planAssessment.parsed && revised.parsed && driftedFromVerified({ plan: planAssessment.parsed.plan, claim: planAssessment.claim }, { plan: revised.parsed.plan })) {
        plannerAttempts.push(retry);
        logStage('planner', retry, fixer.model);
        driftNote = `A revision dropped the verified diagnosis for different files (${plannedFiles(revised.parsed.plan).slice(0, 2).join(', ')}) without contradicting it, so the earlier plan was kept.`;
        break;
      }
      plannerAttempts.push(plannerTurn);
      plannerTurn = retry;
      logStage('planner', retry, fixer.model);
      planAssessment = revised;
    }
  }

  // No usable plan after the correction: the Worker and Critic would only be verifying prose, so stop here.
  if (interactionMode === 'plan' && planAssessment && !planAssessment.parsed && !input.signal?.aborted && !outOfTime()) {
    const costs = mergeTurnCosts([...plannerAttempts, plannerTurn]);
    const tools = summarizeStageTools(stageLog);
    return {
      ...plannerTurn,
      role: 'status',
      failureCategory: 'plan_format',
      text: [
        `The planner (${shortModel(plannerTurn.model ?? plannerBinding.model)}) did not return a usable plan after ${correctionRounds} repair attempt${correctionRounds === 1 ? '' : 's'}. No plan was published or sent for review.`,
        'The request and repository evidence were retained. Recovery stayed within the selected cost level and available planning models.',
        '', '---', 'What the planner returned (unverified):', plannerTurn.text.slice(0, 4000),
        ...(tools.markdown ? ['', '---', tools.markdown] : []),
      ].join('\n').slice(0, 24_000),
      plan: undefined,
      stageTools: tools.records,
      toolsUsed: costs.toolsUsed, artifacts: costs.artifacts, evidenceReceipts: costs.evidenceReceipts,
      costMicros: costs.costMicros, reservedMicros: costs.reservedMicros, noProviderFee: costs.noProviderFee,
    };
  }

  // A plan whose evidence cannot be found in the repository, or whose edits are on code the named page
  // does not use, is not published as ready for review: that is the failure this whole check exists for.
  if (interactionMode === 'plan' && planFiles && planAssessment?.parsed && planAssessment.claim) {
    const claim = planAssessment.claim;
    const reasons: string[] = [];
    if (!planAssessment.parsed.plan.structured?.rootCause?.evidence.length) reasons.push('The plan cites no evidence from the code for its root cause.');
    else if (claim.verified.length === 0) reasons.push('None of the code the plan quotes could be found in the repository.');
    if (correctionSkipped && planAssessment.issues.length) reasons.push(`Nucleas ran out of time before the checks\u2019 ${planAssessment.issues.length} problem${planAssessment.issues.length === 1 ? '' : 's'} could be sent back and fixed (${correctionRounds} of 2 correction rounds ran), so this plan is not approvable: ${planAssessment.issues.slice(0, 2).join(' ')}`);
    if (planAssessment.hard.length) reasons.push(`The plan still contradicts itself or the code after ${correctionRounds} correction round${correctionRounds === 1 ? '' : 's'}${correctionSkipped ? ' (more were skipped: out of time)' : ''}: ${planAssessment.hard.slice(0, 3).join(' ')}`);
    if (claim.evidenceOffPath && claim.offPath.length) reasons.push(`The plan\u2019s evidence and its edits (${claim.offPath.slice(0, 4).join(', ')}) are in files the named page does not use, so they would not change what the page shows.`);
    if (reasons.length) {
      const costs = mergeTurnCosts([...plannerAttempts, plannerTurn]);
      const tools = summarizeStageTools(stageLog);
      const draft = planAssessment.parsed.displayText.replace(/```nucleas-plan[\s\S]*?```/gi, '').trim();
      return {
        ...plannerTurn,
        text: [
          'Nucleas checked this plan against the repository and could not verify it, so it is not ready for review.',
          '', 'Why:', ...reasons.map((r) => `- ${r}`),
          ...(planAssessment.issues.length ? ['', 'Problems the checks found:', ...planAssessment.issues.slice(0, 8).map((i) => `- ${i}`)] : []),
          '', '---', 'Planner draft (unverified):', planAssessment.parsed.plan.markdown.slice(0, 6000) || draft,
          ...(tools.markdown ? ['', '---', tools.markdown] : []),
        ].join('\n').slice(0, 24_000),
        plan: undefined,
        stageTools: tools.records,
        toolsUsed: costs.toolsUsed, artifacts: costs.artifacts, evidenceReceipts: costs.evidenceReceipts,
        costMicros: costs.costMicros, reservedMicros: costs.reservedMicros, noProviderFee: costs.noProviderFee,
      };
    }
  }

  /** What the automatic checks found, for the Worker (to resolve) and the Critic (to weigh). */
  const automatedFindings = (() => {
    if (interactionMode !== 'plan' || !planAssessment?.claim) return '';
    const c = planAssessment.claim;
    const lines: string[] = [];
    const total = c.verified.length + c.unverified.length;
    if (total) lines.push(`${c.verified.length} of ${total} quoted lines were found in the repository.`);
    for (const u of c.unverified) lines.push(`FAILED: ${u.evidence.file}: quote not found: ${u.evidence.quote.slice(0, 100)}`);
    if (c.offPath.length) lines.push(`FAILED: planned edits outside the named page's data path: ${c.offPath.slice(0, 4).join(', ')}`);
    if (c.evidenceOffPath) lines.push('FAILED: none of the quoted evidence is in a file the named page uses.');
    for (const issue of planAssessment.structure.slice(0, 4)) lines.push(`INCOMPLETE: ${issue}`);
    for (const issue of readerCoverageIssues(planAssessment.unaddressed)) lines.push(`INCOMPLETE: ${issue}`);
    for (const issue of planAssessment.extra.slice(0, 4)) lines.push(`${/^Contradiction/.test(issue) ? 'FAILED' : 'INCOMPLETE'}: ${issue}`);
    const context = planAssessment.contexts.length
      ? ['', 'The code around each quoted line. Check that the plan describes what each line belongs to correctly (which entry, function or list):', renderQuoteContexts(planAssessment.contexts.slice(0, 3))].join('\n')
      : '';
    return (lines.length
      ? ['Automated checks on the plan (run by Nucleas against the repository):', ...lines.map((l) => `- ${l}`)].join('\n')
      : 'Automated checks on the plan (run by Nucleas against the repository): every quoted line was found and the edits are on the named page\u2019s data path.') + context + (observedBlock ? `\n\n${observedBlock}\nCheck that the plan explains every row shown here, and that its change would remove the unwanted row without removing the wanted ones.` : '');
  })();

  // Preserve paid planning work without exposing an unverified, approvable plan.
  function interruptedStage(stage: 'Worker' | 'Reviewer', failed: TeamChatTurn, turns: TeamChatTurn[]): TeamChatTurn {
    if (interactionMode === 'plan' && outOfTime()) return publishUnreviewed(turns);
    const costs = mergeTurnCosts(turns);
    const draft = interactionMode === 'plan'
      ? parseNucleasPlan(plannerTurn.text)?.displayText ?? plannerTurn.text.replace(/```nucleas-plan\s*[\s\S]*?```/gi, '').trim()
      : '';
    return {
      ...failed,
      role: 'status',
      plan: undefined,
      text: [
        `${stage} stage (${stage === 'Worker' ? workerBinding!.model : reviewerBinding!.model}) did not complete.`,
        failed.text,
        ...(draft ? ['Planner draft preserved below — verification incomplete; not approved or ready to build.', draft] : []),
      ].join('\n\n'),
      ...costs,
    };
  }

  /** The plan document with Nucleas's own sections: what was verified, other readers of the changed files, unverifiable data. */
  function buildPlan(): IdePlanDocument | undefined {
    if (interactionMode !== 'plan') return undefined;
    const parsed = parseNucleasPlan(plannerTurn.text);
    if (!parsed) return undefined;
    let planned = parsed.plan;
    if (!planFiles || !planAssessment?.claim) return planned;
    const verified = planAssessment.claim;
    const unaddressed = planAssessment.unaddressed;
    // "None found" cannot stand beside readers nobody assessed.
    if (unaddressed.length && planned.structured?.sideEffects) planned = { ...planned, structured: { ...planned.structured, sideEffects: [...withoutNoneClaims(planned.structured.sideEffects), 'NOT ASSESSED: the planner did not say how this change affects the other readers listed under Automatic checks.'] } };
    // "Nothing outstanding" cannot stand beside stored data the plan never considered.
    if (planAssessment.extra.some((x) => /^unverified:/.test(x)) && !planned.structured?.unverified?.length) {
      planned = { ...planned, structured: { ...(planned.structured ?? {}), unverified: ['NOT ASSESSED: whether stored rows the code path reads could keep the symptom alive (see the automatic checks).'] } };
    }
    const open = planAssessment.extra;
    const contexts = planAssessment.contexts;
    const notes = [driftNote, input.observedPage && 'failure' in input.observedPage ? `The live page could not be opened with the admin account (${input.observedPage.failure}), so the plan is based on the code alone.` : '', correctionRounds || correctionSkipped ? `Planner correction rounds run: ${correctionRounds} of 2${correctionSkipped ? ' (the rest were skipped: out of time)' : ''}${planAssessment.issues.length ? `; ${planAssessment.issues.length} problem${planAssessment.issues.length === 1 ? '' : 's'} still open` : ''}.` : ''].filter(Boolean);
    return safely(() => recomposePlan(planned, {
      extraSections: automaticPlanSections({
        check: verified,
        readers: readersOfPlannedFiles(planFiles, plannedFiles(planned), { ...planScope, pageRoute: evidencePack?.page?.route }),
        dataStoreNotes: evidencePack?.unverified ?? [],
        unaddressed,
        contexts,
        remaining: open,
        notes,
        observed: observedWindowText ? { url: input.observedPage && 'url' in input.observedPage ? input.observedPage.url : '', windows: observedWindowText } : undefined,
      }),
      notFound: new Set(verified.unverified.map((u) => u.evidence.quote)),
    }), planned);
  }

  /** Out of time before the Worker/Critic finished: the plan already passed Nucleas's own checks, so publish it, clearly marked as not reviewed. */
  function publishUnreviewed(turns: TeamChatTurn[]): TeamChatTurn {
    const costs = mergeTurnCosts(turns.filter((t) => t.role === 'assistant'));
    const tools = summarizeStageTools(stageLog);
    const built = buildPlan();
    const display = parseNucleasPlan(plannerTurn.text)?.displayText ?? plannerTurn.text.trim();
    const open = planAssessment?.issues.length ?? 0;
    const note = [
      '**Review status: not reviewed (time budget).** Nucleas ran out of time before the Worker and Critic could check this plan, so only the automatic checks against the repository ran.',
      open ? `${open} problem${open === 1 ? ' was' : 's were'} still open after those checks; read the plan critically before building.` : 'Those checks found no open problems.',
    ].join(' ');
    return {
      ...plannerTurn,
      text: [display, '', '---', note, ...(tools.markdown ? ['', tools.markdown] : [])].join('\n').slice(0, 24_000),
      stageTools: tools.records,
      toolsUsed: costs.toolsUsed, artifacts: costs.artifacts, evidenceReceipts: costs.evidenceReceipts,
      costMicros: costs.costMicros, reservedMicros: costs.reservedMicros, noProviderFee: costs.noProviderFee,
      ...(built ? { plan: built } : {}),
    };
  }

  if (interactionMode === 'plan' && remaining() < 45_000 && !input.signal?.aborted) {
    input.onProgress?.('Short on time: publishing the checked plan without the Worker and Critic review');
    return publishUnreviewed([...plannerAttempts, plannerTurn]);
  }

  /** Circuit breaker: one correction pass. */
  const maxCompletionPasses = 3;

  if (input.signal?.aborted) {
    return statusTurn('The chat request was cancelled before completion.', 'cancelled', plannerTurn.runId, {
      costMicros: plannerTurn.costMicros,
      reservedMicros: plannerTurn.reservedMicros,
      noProviderFee: plannerTurn.noProviderFee,
    });
  }

  const distilledPlanner = distillPlannerBriefing(plannerTurn.text, interactionMode);

  const workerBrief = [
    'User request:', planningRequestExcerpt(input.userText, 2000), '', 'Planner briefing / jobs:', distilledPlanner, '',
    ...(automatedFindings ? [automatedFindings, `For each claim in the plan, read the cited file and confirm or refute it with a quoted line (file:line).${/^- (?:FAILED|INCOMPLETE):/m.test(automatedFindings) ? ' Resolve every FAILED or INCOMPLETE item above first.' : ''}`, ''] : []),
    ...(interactionMode === 'build' ? [BUILD_METHOD, ...(guide ? ['', 'Project guide (excerpt):', guide.slice(0, 3000)] : []), ''] : []),
    'Return one concise completion report covering all jobs. Include concrete evidence, checks performed, limitations, and anything still unverified. Do not narrate routine progress.',
  ].join('\n');

  let workerTurn: TeamChatTurn;
  let dodResult: DodResult = { ran: false, state: 'none', checks: [] };
  if (interactionMode === 'build') {
    const execution = await withStage(input.onStage, 'worker', () =>
      // The build runs on the engine's code model for this cost level (the worker pick).
      gatewayFromModelProfile(workerBinding.profileId, workerBinding.model)
        .then(({ gateway }) => ({ endpoint: gateway.endpoint, bearerToken: gateway.bearerToken, model: workerBinding.model }))
        .catch(() => undefined)
        .then((inference) =>
          executeInRemoteSandbox({ organizationId: input.organizationId, projectId: input.projectId, userId: input.userId, task: workerBrief, signal: input.signal, ...(inference ? { inference } : {}) })
        )
    ).catch((error) => ({ error: error instanceof Error ? error.message : 'Sandbox execution failed.' }));
    if (execution && 'error' in execution) {
      workerTurn = statusTurn(execution.error, 'execution_unavailable');
    } else if (execution) {
      dodResult = evaluateDefinitionOfDone(execution.evidence);
      const checks = execution.evidence.filter((item) => item.kind !== 'definition_of_done').map((item) => `${item.command.join(' ')}: ${item.timedOut ? 'timed out' : `exit ${item.exitCode}`}`).join('\n');
      workerTurn = {
        requestId: execution.requestId,
        role: 'assistant',
        runId: execution.artifactId,
        noProviderFee: true,
        costMicros: 0,
        reservedMicros: 0,
        toolsUsed: ['sandbox_edit', 'command_execute'],
        model: workerBinding.model,
        // The worker's own typecheck/lint result goes first so it survives the Reviewer's excerpt limit.
        text: [
          formatDefinitionOfDone(dodResult),
          execution.summary,
          `Model requested: ${execution.routing.requestedModel}`,
          `Model reported by provider: ${execution.routing.providerReportedModels.join(', ') || 'not reported'}`,
          `Base commit: ${execution.baseCommit}`,
          `Changed files:\n${execution.changedFiles.map((file) => `- ${file}`).join('\n') || '- none'}`,
          execution.verification
            ? `Worker payload: verified · ${execution.verification.payloadSha256.slice(0, 12)} · ${execution.verification.checksPassed}/${execution.verification.checksObserved} recorded checks passed`
            : 'Worker payload: legacy worker response (verification receipt unavailable)',
          checks ? `Checks:\n${checks}` : 'Checks: none recorded',
          execution.limitations.length ? `Limitations:\n${execution.limitations.map((item) => `- ${item}`).join('\n')}` : '',
          `Patch artifact: /api/projects/${String(input.projectId)}/ai/ide/executions/${execution.artifactId}`,
          execution.patch ? `Patch excerpt:\n\`\`\`diff\n${execution.patch.slice(0, 3500)}\n\`\`\`` : '',
        ].filter(Boolean).join('\n\n').slice(0, 8000),
      };
    } else {
      workerTurn = await runStage({ stage: 'worker', binding: workerBinding, userText: workerBrief, priorTurns: [] });
    }
  } else {
    workerTurn = await runStage({ stage: 'worker', binding: workerBinding, userText: workerBrief, priorTurns: [] });
    // Medium cost: when the free worker fails, one retry on the level's paid model.
    if (workerTurn.role !== 'assistant' && workerFallback) {
      workerTurn = await runStage({ stage: 'worker', binding: workerFallback, userText: workerBrief, priorTurns: [] });
    }
  }
  if (workerTurn.role !== 'assistant') {
    return interruptedStage('Worker', workerTurn, [plannerTurn, workerTurn]);
  }
  logStage('worker', workerTurn, workerBinding.model);

  let plan: IdePlanDocument | undefined = buildPlan();

  const assistantStages: TeamChatTurn[] = [...plannerAttempts, plannerTurn, workerTurn];
  let reviewerTurn: TeamChatTurn | null = null;
  let finalChatAnswer: string | null = null;
  let reviewerFormatCorrection = '';
  let noChangeSnapshot: Awaited<ReturnType<typeof getRepoSnapshot>> | null | undefined;
  let noChangeNote = '';
  const WORKER_UNREAD_NOTE = '(Earlier Worker report; it read no files, so treat its statements about the repository as unverified.)';
  // Whether the Worker actually read anything: a Worker with no tool calls can only guess about the repository.
  let workerRead = Boolean(workerTurn.toolsUsed?.some(tool => tool.startsWith('repo_')));
  let correctionBinding = workerBinding;

  if (reviewerBinding) {
    for (let pass = 0; pass < maxCompletionPasses; pass += 1) {
      if (input.signal?.aborted) {
        const costs = mergeTurnCosts(assistantStages);
        return statusTurn('The chat request was cancelled before completion.', 'cancelled', workerTurn.runId, {
          costMicros: costs.costMicros,
          reservedMicros: costs.reservedMicros,
          noProviderFee: costs.noProviderFee,
        });
      }
      reviewerTurn = await runStage({
        stage: 'reviewer',
        binding: reviewerBinding,
        userText: [
          'User request:',
          planningRequestExcerpt(input.userText, 1500),
          '',
          'Planner briefing:',
          distilledPlanner,
          '',
          'Worker output:',
          workerTurn.text.slice(0, 6000),
          ...(interactionMode === 'plan' && !workerRead ? ['', 'The Worker read no files, so its statements about the repository are unverified guesses. Rely on the automated checks, the code excerpts and any "Repository lookups run by Nucleas" above, not on the Worker\u2019s claims about files.'] : []),
          '',
          ...(automatedFindings ? [automatedFindings, ''] : []),
          'Review all acceptance criteria in one batch. Decide accept vs needs_more. End with a nucleas-gate fence (all interaction modes).',
          reviewerFormatCorrection,
        ].join('\n'),
        priorTurns: [],
      });
      assistantStages.push(reviewerTurn);
      logStage('reviewer', reviewerTurn, reviewerBinding.model);
      if (reviewerTurn.role !== 'assistant' || !reviewerTurn.text.trim()) {
        return interruptedStage('Reviewer', reviewerTurn, assistantStages);
      }

      let gate = parseReviewerGate(reviewerTurn.text);
      if (gate.status === 'accept' && interactionMode !== 'build') {
        // Deterministic backstop: a "nothing found / no change needed" report cannot be accepted while
        // files mentioning the user's own terms have not been looked at.
        if (claimsNothingFound(workerTurn.text)) noChangeSnapshot ??= await getRepoSnapshot(input.organizationId, input.projectId).catch(() => null);
        const guard = noChangeSnapshot?.ok
          ? checkNoChangeClaim({ userText: input.userText, workerText: workerTurn.text, files: noChangeSnapshot.snapshot.files, scope: evidencePack?.scope })
          : null;
        if (guard) {
          const paths = guard.unexplored.map((item) => item.path).join(', ');
          if (pass < maxCompletionPasses - 1) {
            gate = { status: 'needs_more', jobs: guard.jobs, reason: `The report says nothing was found, but ${paths} mention${guard.unexplored.length === 1 ? 's' : ''} the request's terms and ${guard.unexplored.length === 1 ? 'was' : 'were'} not covered.` };
          } else {
            noChangeNote = `Nucleas check: this report says nothing was found or needs changing, but ${paths} mention the terms in your request and were never examined. Treat the conclusion as unverified.`;
            plan = undefined; // An unverified "no change" must not publish a ready-for-review plan.
          }
        }
      }
      if (gate.status === 'accept') {
        if (interactionMode === 'plan' && !plan) {
          plan = planFromVerifiedFallback(input.userText, plannerTurn.text, workerTurn.text);
        }
        finalChatAnswer = gate.answer.trim() || reviewerTurn.text.trim();
        break;
      }

      if (pass >= maxCompletionPasses - 1 || remaining() < 70_000) {
        const draftMarkdown = interactionMode === 'plan' ? plan?.markdown : undefined;
        plan = undefined; // A needs_more gate must never publish a ready-for-review plan.
        // Circuit breaker: return best effort from last Worker + Reviewer prose.
        finalChatAnswer =
          [
            draftMarkdown ? `Plan draft (not approved; the Critic was not satisfied):\n\n${draftMarkdown}` : workerTurn.text.trim(),
            '',
            '---',
            'Analysis stopped after the safety continue limit before the Reviewer fully accepted.',
            gate.reason ? `Still missing: ${gate.reason}` : '',
            gate.jobs.length ? `Remaining jobs: ${gate.jobs.join('; ')}` : '',
          ]
            .filter(Boolean)
            .join('\n')
            .slice(0, 24_000);
        break;
      }

      // A malformed/missing gate is a Reviewer protocol failure, not missing repository work.
      // Retry the Reviewer against the same evidence instead of making the Worker repeat reads.
      if (['missing_gate_fence', 'malformed_gate_json', 'invalid_gate_object', 'empty_accepted_answer']
        .includes(gate.reason ?? '')) {
        reviewerFormatCorrection = [
          '',
          `Your prior review failed the response contract (${gate.reason}).`,
          'Re-evaluate the same evidence and return complete user-facing prose followed by exactly one valid nucleas-gate JSON fence.',
        ].join('\n');
        continue;
      }

      if (input.signal?.aborted) {
        const costs = mergeTurnCosts(assistantStages);
        return statusTurn('The chat request was cancelled before completion.', 'cancelled', workerTurn.runId, {
          costMicros: costs.costMicros,
          reservedMicros: costs.reservedMicros,
          noProviderFee: costs.noProviderFee,
        });
      }

      // The checks the Critic asks for are run by Nucleas itself against the repository: a Worker with no tools would guess.
      const lookups = interactionMode === 'plan' && planFiles ? safely(() => repoLookups(planFiles, [...gate.jobs, gate.reason ?? ''], evidencePack?.terms ?? []), '') : '';
      if (interactionMode === 'plan' && lookups && !workerRead && !workerFallback) {
        workerTurn = { ...workerTurn, text: [WORKER_UNREAD_NOTE, workerTurn.text.replace(WORKER_UNREAD_NOTE, '').trim().slice(0, 4500), '', lookups].join('\n') };
        assistantStages.push(workerTurn);
        continue;
      }
      // A plausible prose answer with no repository inspection is a worker failure too.
      // Use the configured fallback for the critic's concrete jobs, retaining all prior costs.
      if (interactionMode === 'plan' && !workerRead && workerFallback) correctionBinding = workerFallback;
      workerTurn = await runStage({
        stage: 'worker',
        binding: correctionBinding,
        userText: [
          'User request:',
          planningRequestExcerpt(input.userText, 2000),
          '',
          'Planner briefing / jobs:',
          distilledPlanner,
          ...(lookups ? ['', lookups] : []),
          '',
          'Reviewer needs_more — execute these jobs completely with repo_search/repo_read and quoted evidence:',
          ...gate.jobs.map((job, index) => `${index + 1}. ${job}`),
          gate.reason ? `Reason: ${gate.reason}` : '',
          '',
          'Prior Worker findings (continue from these; do not discard):',
          workerTurn.text.slice(0, 4000),
        ]
          .filter(Boolean)
          .join('\n'),
        priorTurns: [],
      });
      assistantStages.push(workerTurn);
      if (workerTurn.role !== 'assistant') {
        return interruptedStage('Worker', workerTurn, assistantStages);
      }
      logStage('worker', workerTurn, correctionBinding.model);
      workerRead = workerRead || Boolean(workerTurn.toolsUsed?.some(tool => tool.startsWith('repo_')));
      if (lookups) workerTurn = { ...workerTurn, text: `${workerTurn.text.trim()}\n\n${lookups}` };
    }
  }

  const costs = mergeTurnCosts(assistantStages.filter((t) => t.role === 'assistant'));
  if (!reviewerBinding) plan = undefined;

  const toolSummary = summarizeStageTools(stageLog, { buildMode: interactionMode === 'build' });
  // Nucleas's own findings about how trustworthy this run is, appended after the model text.
  const footer = [
    dodResult.state === 'failed' || dodResult.state === 'incomplete' ? `**Nucleas check:** ${formatDefinitionOfDone(dodResult)}` : '',
    noChangeNote,
    ...toolSummary.warnings.map((warning) => `⚠ ${warning}`),
    toolSummary.markdown,
  ].filter(Boolean).join('\n\n');
  const withFooter = (text: string) => (footer ? `${text.trim()}\n\n---\n${footer}` : text.trim());

  function reviewerUserFacingText(raw: string): string {
    if (finalChatAnswer) return finalChatAnswer.trim();
    const gate = parseReviewerGate(raw);
    if (gate.status === 'accept') return gate.answer.trim();
    return raw.replace(/```nucleas-gate\s*[\s\S]*?```/i, '').trim() || raw.trim();
  }

  if (reviewerTurn?.role === 'assistant' && reviewerTurn.text.trim()) {
    if (interactionMode === 'chat') {
      return {
        ...reviewerTurn,
        text: withFooter(reviewerUserFacingText(reviewerTurn.text)),
        stageTools: toolSummary.records,
        toolsUsed: costs.toolsUsed,
        artifacts: costs.artifacts,
        evidenceReceipts: costs.evidenceReceipts,
        costMicros: costs.costMicros,
        reservedMicros: costs.reservedMicros,
        noProviderFee: costs.noProviderFee,
        ...(plan ? { plan } : {}),
      };
    }

    if (interactionMode === 'plan' && plan) {
      const display = parseNucleasPlan(plannerTurn.text)?.displayText ?? plannerTurn.text.trim();
      return {
        ...workerTurn,
        text: withFooter([
          display,
          '',
          '---',
          '**Worker verification:**',
          workerTurn.text.trim(),
          '',
          '---',
          `**Reviewer (${reviewerBinding!.model}):**`,
          reviewerUserFacingText(reviewerTurn.text),
        ].join('\n')),
        stageTools: toolSummary.records,
        toolsUsed: costs.toolsUsed,
        artifacts: costs.artifacts,
        evidenceReceipts: costs.evidenceReceipts,
        costMicros: costs.costMicros,
        reservedMicros: costs.reservedMicros,
        noProviderFee: costs.noProviderFee,
        plan,
      };
    }

    return {
      ...workerTurn,
      text: withFooter(interactionMode === 'plan' && finalChatAnswer ? finalChatAnswer : [
        workerTurn.text.trim(),
        '',
        '---',
        `**Reviewer (${reviewerBinding!.model}):**`,
        reviewerUserFacingText(reviewerTurn.text),
      ].join('\n')),
      stageTools: toolSummary.records,
      toolsUsed: costs.toolsUsed,
      artifacts: costs.artifacts,
      evidenceReceipts: costs.evidenceReceipts,
      costMicros: costs.costMicros,
      reservedMicros: costs.reservedMicros,
      noProviderFee: costs.noProviderFee,
      ...(plan ? { plan } : {}),
    };
  }

  return {
    ...workerTurn,
    text: withFooter(workerTurn.text),
    stageTools: toolSummary.records,
    toolsUsed: costs.toolsUsed,
    artifacts: costs.artifacts,
    evidenceReceipts: costs.evidenceReceipts,
    costMicros: costs.costMicros,
    reservedMicros: costs.reservedMicros,
    noProviderFee: costs.noProviderFee,
    ...(plan ? { plan } : {}),
  };
}
