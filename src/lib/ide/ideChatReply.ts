import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { AiHttpError } from '@/lib/ai/control/access';
import { mergeAbortSignals } from '@/lib/ai/control/mergeAbortSignals';
import type { RepositoryEvidenceReceipt } from '@/lib/ai/evidenceReceipts';
import type { StageToolRecord } from '@/lib/ai/stageTools';
import { encodeIdeChatNdjsonLine, type IdeChatStreamEvent } from '@/lib/ide/ideChatStream';
import { isMongoDuplicateKeyError, isMongoNetworkError, MONGO_NETWORK_USER_MESSAGE } from '@/lib/utils/mongoErrors';

export function turnPayload(turn: {
  requestId: string;
  role: 'user' | 'assistant' | 'status';
  text: string;
  failureCategory?: string;
  debugHint?: string;
  runId?: string;
  costMicros?: number | null;
  reservedMicros?: number | null;
  noProviderFee?: boolean;
  toolsUsed?: string[];
  artifacts?: { kind: 'image'; assetId: string; name: string; url: string }[];
  evidenceReceipts?: RepositoryEvidenceReceipt[];
  stageTools?: StageToolRecord[];
  plan?: {
    title: string;
    summary: string;
    steps: string[];
    markdown: string;
    status: 'ready_for_review' | 'approved' | 'building';
  };
}) {
  return {
    requestId: turn.requestId,
    role: turn.role,
    text: turn.text,
    failureCategory: turn.failureCategory ?? null,
    debugHint: turn.debugHint ?? null,
    runId: turn.runId ?? null,
    costMicros: turn.costMicros ?? null,
    reservedMicros: turn.reservedMicros ?? null,
    noProviderFee: turn.noProviderFee ?? false,
    artifacts: turn.artifacts ?? [],
    toolsUsed: turn.toolsUsed ?? [],
    evidenceReceipts: turn.evidenceReceipts ?? [],
    stageTools: turn.stageTools ?? [],
    ...(turn.plan ? { plan: turn.plan } : {}),
  };
}

function streamErrorMessage(error: unknown): string {
  if (error instanceof AiHttpError) return error.message;
  if (error instanceof z.ZodError) return 'Invalid input. Check lengths, criteria, and dependencies.';
  if (isMongoDuplicateKeyError(error)) return 'Request already exists. Refresh before retrying.';
  if (typeof error === 'object' && error && 'name' in error && error.name === 'ValidationError') {
    return 'Unable to save this AI credential. Check required fields and try again.';
  }
  if (isMongoNetworkError(error)) return MONGO_NETWORK_USER_MESSAGE;
  return 'AI operation unavailable. Check server configuration and transaction support.';
}

export function wantsNdjsonStream(request: NextRequest, streamFlag?: boolean): boolean {
  if (streamFlag === true) return true;
  const accept = request.headers.get('accept') ?? '';
  return accept.includes('application/x-ndjson');
}

export function ndjsonResponse(
  request: NextRequest,
  run: (send: (event: IdeChatStreamEvent) => void, signal: AbortSignal) => Promise<void>
): Response {
  const streamAbort = new AbortController();
  const signal = mergeAbortSignals(request.signal, streamAbort.signal);
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (event: IdeChatStreamEvent) => {
        controller.enqueue(encoder.encode(encodeIdeChatNdjsonLine(event)));
      };
      try {
        await run(send, signal);
      } catch (error) {
        if (!signal.aborted) {
          try {
            send({ type: 'error', error: streamErrorMessage(error) });
          } catch {
            // Client already disconnected.
          }
        }
      } finally {
        try {
          controller.close();
        } catch {
          // Already closed after cancel.
        }
      }
    },
    cancel() {
      streamAbort.abort();
    },
  });
  return new Response(stream, {
    headers: {
      'Content-Type': 'application/x-ndjson; charset=utf-8',
      'Cache-Control': 'private, no-store',
    },
  });
}
