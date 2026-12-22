import 'server-only';
import { z } from 'zod';
import { AiHttpError } from './access';
import { isMongoDuplicateKeyError, isMongoNetworkError, MONGO_NETWORK_USER_MESSAGE } from '@/lib/utils/mongoErrors';
import { noStoreJson } from '@/lib/api/noStoreJson';

export async function readAiBody(request: Request): Promise<unknown> {
  if (!request.headers.get('content-type')?.startsWith('application/json')) throw new AiHttpError(415, 'JSON required.');
  const reader = request.body?.getReader();
  if (!reader) throw new AiHttpError(400, 'Request body required.');
  let length = 0;
  const chunks: Uint8Array[] = [];
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > 196608) { await reader.cancel(); throw new AiHttpError(413, 'Request too large.'); }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  try { return JSON.parse(new TextDecoder().decode(bytes)); }
  catch { throw new AiHttpError(400, 'Invalid JSON.'); }
}

export function aiError(error: unknown) {
  if (error instanceof AiHttpError) return noStoreJson({ error: error.message }, error.status);
  if (error instanceof z.ZodError) return noStoreJson({ error: 'Invalid input. Check lengths, criteria, and dependencies.' }, 400);
  if (isMongoDuplicateKeyError(error)) {
    return noStoreJson({ error: 'Request already exists. Refresh before retrying.' }, 409);
  }
  // Mongoose document validation (e.g. required fields) — keep message generic, no schema dump.
  if (typeof error === 'object' && error && 'name' in error && error.name === 'ValidationError') {
    return noStoreJson({ error: 'Unable to save this AI credential. Check required fields and try again.' }, 400);
  }
  if (isMongoNetworkError(error)) {
    return noStoreJson({ error: MONGO_NETWORK_USER_MESSAGE }, 503);
  }
  return noStoreJson({ error: 'AI operation unavailable. Check server configuration and transaction support.' }, 503);
}
