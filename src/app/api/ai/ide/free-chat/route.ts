import { NextRequest } from 'next/server';
import { randomUUID } from 'crypto';
import { AiHttpError, requireOrganizationAccess } from '@/lib/ai/control/access';
import { aiError, readAiBody } from '@/lib/ai/control/http';
import { attemptDirectModelChat } from '@/lib/ai/ideDirectChat';
import { isIdeDirectMode, normalizeIdeChatMode } from '@/lib/ide/modes';
import { ideChatSchema } from '@/lib/ide/ideChatSchema';
import { appendIdeChatTurns, clearIdeChatTurnPlan, loadIdeChatHistory } from '@/lib/ide/chatHistory';
import { freeChatLedgerProjectId } from '@/lib/ide/freeChat';
import { ndjsonResponse, turnPayload, wantsNdjsonStream } from '@/lib/ide/ideChatReply';
import { noStoreJson } from '@/lib/api/noStoreJson';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

export async function GET(request: NextRequest) {
  try {
    const access = await requireOrganizationAccess(request);
    const modeRaw = request.nextUrl.searchParams.get('mode')?.trim() ?? '';
    const mode = normalizeIdeChatMode(modeRaw);
    if (!mode || !isIdeDirectMode(mode)) {
      throw new AiHttpError(400, 'Free Chat only supports Direct mode.');
    }
    const modelProfileId = request.nextUrl.searchParams.get('modelProfileId')?.trim() ?? '';
    const model = request.nextUrl.searchParams.get('model')?.trim() ?? '';
    const projectId = freeChatLedgerProjectId(access.organizationId);
    const turns = await loadIdeChatHistory({
      organizationId: access.organizationId,
      projectId,
      userId: access.userId,
      mode,
      modelProfileId,
      model,
    });
    return noStoreJson({ mode, turns, freeChat: true });
  } catch (error) {
    return aiError(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const access = await requireOrganizationAccess(request);
    const input = ideChatSchema.parse(await readAiBody(request));
    if (!isIdeDirectMode(input.mode)) {
      throw new AiHttpError(400, 'Free Chat only supports Direct mode.');
    }
    if (!input.modelProfileId?.trim() || !input.model?.trim()) {
      throw new AiHttpError(400, 'Choose a company credential and model for Free Chat.');
    }

    const projectId = freeChatLedgerProjectId(access.organizationId);
    const userRequestId = randomUUID();
    const stream = wantsNdjsonStream(request, input.stream);

    const persistScope = {
      organizationId: access.organizationId,
      projectId,
      userId: access.userId,
      mode: input.mode,
      modelProfileId: input.modelProfileId,
      model: input.model,
    };

    const persistUserTurn = async () =>
      appendIdeChatTurns({
        ...persistScope,
        turns: [{ requestId: userRequestId, role: 'user', text: input.text }],
      });

    const persistAndPayload = async (
      turn: Awaited<ReturnType<typeof attemptDirectModelChat>>,
      userPersisted: boolean
    ) => {
      const payload = turnPayload(turn);
      const assistantPersisted = await appendIdeChatTurns({
        ...persistScope,
        turns: [payload],
      });
      return { payload, historyPersisted: userPersisted && assistantPersisted };
    };

    if (stream) {
      return ndjsonResponse(request, async (send, signal) => {
        const userPersisted = await persistUserTurn();
        const turn = await attemptDirectModelChat({
          projectName: 'Free Chat',
          organizationId: access.organizationId,
          projectId,
          userId: access.userId,
          userText: input.text,
          priorTurns: input.history,
          modelProfileId: input.modelProfileId!,
          model: input.model!,
          ruleTexts: [],
          interactionMode: input.interactionMode,
          includeRepoTools: false,
          signal,
          onStage: (stage, status) => send({ type: 'stage', stage, status }),
        });
        const { payload, historyPersisted } = await persistAndPayload(turn, userPersisted);
        send({
          type: 'turn',
          turn: payload,
          mode: input.mode,
          modelProfileId: input.modelProfileId,
          model: input.model,
          rulesApplied: 0,
          freeChat: true,
          historyPersisted,
        });
      });
    }

    const userPersisted = await persistUserTurn();
    const turn = await attemptDirectModelChat({
      projectName: 'Free Chat',
      organizationId: access.organizationId,
      projectId,
      userId: access.userId,
      userText: input.text,
      priorTurns: input.history,
      modelProfileId: input.modelProfileId!,
      model: input.model!,
      ruleTexts: [],
      interactionMode: input.interactionMode,
      includeRepoTools: false,
      signal: request.signal,
    });
    const { payload, historyPersisted } = await persistAndPayload(turn, userPersisted);
    return noStoreJson({
      turn: payload,
      mode: input.mode,
      modelProfileId: input.modelProfileId,
      model: input.model,
      rulesApplied: 0,
      freeChat: true,
      historyPersisted,
    });
  } catch (error) {
    return aiError(error);
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const access = await requireOrganizationAccess(request);
    const requestId = request.nextUrl.searchParams.get('requestId')?.trim() ?? '';
    if (!requestId) {
      throw new AiHttpError(400, 'Provide the chat turn requestId to reject.');
    }
    const projectId = freeChatLedgerProjectId(access.organizationId);
    const cleared = await clearIdeChatTurnPlan({
      organizationId: access.organizationId,
      projectId,
      userId: access.userId,
      requestId,
    });
    return noStoreJson({ ok: true, cleared });
  } catch (error) {
    return aiError(error);
  }
}
