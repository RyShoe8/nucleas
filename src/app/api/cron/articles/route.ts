import { NextRequest, NextResponse } from 'next/server';
import connectDB from '@/lib/db/mongodb';
import { startDueDigests } from '@/lib/watches/digest';
import { resumeStaleArticles } from '@/lib/articles/pipeline';
import { defaultArticleDeps } from '@/lib/articles/deps';
import { noStoreJson } from '@/lib/api/noStoreJson';
import { cronDenied } from '@/lib/security/bearer';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 300;

/**
 * Starts digests whose period is over, then advances one waiting article run (digests included). Its own
 * cron so an article run (up to 240 s) never shares a request with mailbox scans.
 */
export async function GET(request: NextRequest) {
  const denied = cronDenied(request);
  if (denied) return denied;
  try {
    await connectDB();
    const digests = await startDueDigests({ limit: 2 }).catch((error: unknown) => {
      console.error('[cron/articles] starting digests failed', error instanceof Error ? error.message : 'unknown');
      return { started: 0 };
    });
    const articlesResumed = await resumeStaleArticles(defaultArticleDeps, 1).catch((error: unknown) => {
      console.error('[cron/articles] resuming articles failed', error instanceof Error ? error.message : 'unknown');
      return 0;
    });
    return noStoreJson({ digestsStarted: digests.started, articlesResumed });
  } catch (error) {
    console.error('[cron/articles] failed', error instanceof Error ? error.message : 'unknown');
    return NextResponse.json({ error: 'Article runs unavailable.' }, { status: 503 });
  }
}
