import { z } from 'zod';
import { requirePlatformAdmin } from '@/lib/auth/requirePlatformAdmin';
import { AiHttpError } from '@/lib/ai/control/access';
import { aiError, readAiBody } from '@/lib/ai/control/http';
import { readExecutionProbe, runExecutionProbe } from '@/lib/ai/control/executionProbe';
import { noStoreJson } from '@/lib/api/noStoreJson';
export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 60;
export async function GET() {
  const auth = await requirePlatformAdmin(); if (auth.error) return auth.error;
  try { return noStoreJson(await readExecutionProbe()); } catch (error) { return aiError(error); }
}
export async function POST(request: Request) {
  const auth = await requirePlatformAdmin(); if (auth.error) return auth.error;
  try {
    if (request.headers.get('origin') !== new URL(request.url).origin) throw new AiHttpError(403, 'Invalid request origin.');
    z.object({ confirm: z.literal(true) }).strict().parse(await readAiBody(request));
    return noStoreJson(await runExecutionProbe(String(auth.user._id)));
  } catch (error) { return aiError(error); }
}
