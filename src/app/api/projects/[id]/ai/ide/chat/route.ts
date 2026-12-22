import { NextRequest } from 'next/server';
import { randomUUID } from 'crypto';
import { AiHttpError, requireAiProject } from '@/lib/ai/control/access';
import { aiError, readAiBody } from '@/lib/ai/control/http';
import { attemptOrchestratedIdeReply } from '@/lib/ai/teamChat';
import { attemptDirectModelChat } from '@/lib/ai/ideDirectChat';
import {
  isIdeChatMode,
  isIdeDirectMode,
  isIdeOrchestratedMode,
  normalizeIdeChatMode,
} from '@/lib/ide/modes';
import { ideChatSchema } from '@/lib/ide/ideChatSchema';
import { loadIdeTaskRuleTexts } from '@/lib/ide/loadTaskRules';
import {
  appendIdeChatTurns,
  clearIdeChatTurnPlan,
  findExistingIdeAssistantTurn,
  loadIdeChatHistory,
} from '@/lib/ide/chatHistory';
import type { IdeChatStageCallback } from '@/lib/ide/ideChatStream';
import { mergeAbortSignals } from '@/lib/ai/control/mergeAbortSignals';
import { ndjsonResponse, turnPayload, wantsNdjsonStream } from '@/lib/ide/ideChatReply';
import { noStoreJson } from '@/lib/api/noStoreJson';

export const dynamic = 'force-dynamic';
export const maxDuration = 800; // Vercel Pro with Fluid Compute allows up to 800 s; the plan budgets below are sized to it.
type Context = { params: Promise<{ id: string }> };

export async function GET(request: NextRequest, context: Context) {
  try {
    const access = await requireAiProject(request, (await context.params).id, false, true);
    const modeRaw = request.nextUrl.searchParams.get('mode')?.trim() ?? '';
    const mode = normalizeIdeChatMode(modeRaw);
    if (!mode || !isIdeChatMode(mode)) {
      throw new AiHttpError(400, 'Invalid IDE chat mode.');
    }
    const modelProfileId = request.nextUrl.searchParams.get('modelProfileId')?.trim() ?? '';
    const model = request.nextUrl.searchParams.get('model')?.trim() ?? '';
    const turns = await loadIdeChatHistory({
      organizationId: access.organizationId,
      projectId: access.project._id,
      userId: access.userId,
      mode,
      modelProfileId: isIdeDirectMode(mode) ? modelProfileId : undefined,
      model: isIdeDirectMode(mode) ? model : undefined,
    });
    return noStoreJson({ mode, turns });
  } catch (error) {
    return aiError(error);
  }
}

export async function POST(request: NextRequest, context: Context) {
  try {
    const access = await requireAiProject(request, (await context.params).id, false, true);
    const input = ideChatSchema.parse(await readAiBody(request));
    const mode = input.mode;
    const ruleTexts = await loadIdeTaskRuleTexts(access.organizationId, access.project._id, mode);
    const userRequestId = input.clientRequestId?.trim() || randomUUID();
    const stream = wantsNdjsonStream(request, input.stream);

    const existingAssistantTurn = await findExistingIdeAssistantTurn({
      organizationId: access.organizationId,
      projectId: access.project._id,
      userId: access.userId,
      requestId: userRequestId,
    });
    if (existingAssistantTurn) {
      const payload = turnPayload({
        requestId: existingAssistantTurn.requestId,
        role: existingAssistantTurn.role,
        text: existingAssistantTurn.text,
        failureCategory: existingAssistantTurn.failureCategory ?? undefined,
        debugHint: existingAssistantTurn.debugHint ?? undefined,
        runId: existingAssistantTurn.runId ?? undefined,
        costMicros: existingAssistantTurn.costMicros ?? undefined,
        reservedMicros: existingAssistantTurn.reservedMicros ?? undefined,
        noProviderFee: existingAssistantTurn.noProviderFee ?? undefined,
        toolsUsed: existingAssistantTurn.toolsUsed ?? undefined,
        artifacts: existingAssistantTurn.artifacts ?? undefined,
        evidenceReceipts: existingAssistantTurn.evidenceReceipts ?? undefined,
        stageTools: existingAssistantTurn.stageTools ?? undefined,
        plan: existingAssistantTurn.plan ?? undefined,
      });
      if (stream) {
        return ndjsonResponse(request, async (send) => {
          send({
            type: 'turn',
            turn: payload,
            mode,
            rulesApplied: ruleTexts.length,
            historyPersisted: true,
          });
        });
      }
      return noStoreJson({
        turn: payload,
        mode,
        rulesApplied: ruleTexts.length,
        historyPersisted: true,
      });
    }

    const persistScope = {
      organizationId: access.organizationId,
      projectId: access.project._id,
      userId: access.userId,
      mode,
      modelProfileId: input.modelProfileId,
      model: input.model,
    };

    const logPersistFailure = (which: 'user' | 'assistant', ok: boolean) => {
      if (ok) return;
      console.error('[ide/chat] history persist failed', {
        which,
        projectId: String(access.project._id),
        mode,
        userId: access.userId,
      });
    };

    const persistUserTurn = async () => {
      const ok = await appendIdeChatTurns({
        ...persistScope,
        turns: [{ requestId: userRequestId, role: 'user', text: input.text }],
      });
      logPersistFailure('user', ok);
      return ok;
    };

    const persistAssistantTurn = async (reply: ReturnType<typeof turnPayload>) => {
      const ok = await appendIdeChatTurns({
        ...persistScope,
        turns: [reply],
      });
      logPersistFailure('assistant', ok);
      return ok;
    };

    const deadlineController = new AbortController();
    const deadlineTimeout = setTimeout(() => {
      deadlineController.abort(new Error('Serverless execution deadline approaching (260s limit).'));
    }, 260_000);

    try {
      const runChat = async (incomingSignal: AbortSignal, onStage?: IdeChatStageCallback) => {
        const signal = mergeAbortSignals(incomingSignal, deadlineController.signal);
        const userPersisted = await persistUserTurn();

        if (isIdeDirectMode(mode)) {
          const turn = await attemptDirectModelChat({
            projectName: access.project.name,
            organizationId: access.organizationId,
            projectId: access.project._id,
            userId: access.userId,
            userText: input.text,
            priorTurns: input.history,
            modelProfileId: input.modelProfileId!,
            model: input.model!,
            ruleTexts,
            interactionMode: input.interactionMode,
            signal,
            onStage,
          });
          const payload = turnPayload(turn);
          const assistantPersisted = await persistAssistantTurn(payload);
          return {
            turn: payload,
            mode,
            modelProfileId: input.modelProfileId,
            model: input.model,
            rulesApplied: ruleTexts.length,
            historyPersisted: userPersisted && assistantPersisted,
          };
        }

        if (!isIdeOrchestratedMode(mode)) {
          throw new AiHttpError(400, 'Invalid IDE chat mode.');
        }
        const turn = await attemptOrchestratedIdeReply({
          projectName: access.project.name,
          organizationId: access.organizationId,
          projectId: access.project._id,
          userId: access.userId,
          userText: input.text,
          priorTurns: input.history,
          ruleTexts,
          interactionMode: input.interactionMode,
          level: input.level,
          signal,
          onStage,
          ...(input.interactionMode === 'plan' ? { budgetMs: 700_000 } : {}),
        });
        const payload = turnPayload(turn);
        const assistantPersisted = await persistAssistantTurn(payload);
        return {
          turn: payload,
          mode,
          rulesApplied: ruleTexts.length,
          historyPersisted: userPersisted && assistantPersisted,
        };
      };

      if (stream) {
        return ndjsonResponse(request, async (send, signal) => {
          const result = await runChat(signal, (stage, status) => send({ type: 'stage', stage, status }));
          send({
            type: 'turn',
            turn: result.turn,
            mode: result.mode,
            modelProfileId: 'modelProfileId' in result ? result.modelProfileId : undefined,
            model: 'model' in result ? result.model : undefined,
            rulesApplied: result.rulesApplied,
            historyPersisted: result.historyPersisted,
          });
        });
      }

      const result = await runChat(request.signal);
      return noStoreJson(result);
    } finally {
      clearTimeout(deadlineTimeout);
    }
  } catch (error) {
    return aiError(error);
  }
}

export async function DELETE(request: NextRequest, context: Context) {
  try {
    const access = await requireAiProject(request, (await context.params).id, false, true);
    const requestId = request.nextUrl.searchParams.get('requestId')?.trim() ?? '';
    if (!requestId) {
      throw new AiHttpError(400, 'Provide the chat turn requestId to reject.');
    }
    const cleared = await clearIdeChatTurnPlan({
      organizationId: access.organizationId,
      projectId: access.project._id,
      userId: access.userId,
      requestId,
    });
    return noStoreJson({ ok: true, cleared });
  } catch (error) {
    return aiError(error);
  }
}
