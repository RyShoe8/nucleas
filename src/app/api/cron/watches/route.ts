import { NextRequest, NextResponse } from 'next/server';
import connectDB from '@/lib/db/mongodb';
import { scanDueWatches } from '@/lib/watches/runWatch';
import { checkMailboxConnections } from '@/lib/watches/mailboxHealth';
import { draftPostsForNewlyFlagged } from '@/lib/watches/posts';
import { noStoreJson } from '@/lib/api/noStoreJson';
import { cronDenied } from '@/lib/security/bearer';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 300;

/** Scans the content watches whose interval has passed, within one time budget. Digests and articles run on /api/cron/articles. */
export async function GET(request: NextRequest) {
  const denied = cronDenied(request);
  if (denied) return denied;
  try {
    await connectDB();
    // First, so a failed scan or a long run never starves the check that keeps mailboxes connected.
    const mailboxes = await checkMailboxConnections().catch((error: unknown) => {
      console.error('[cron/watches] mailbox check failed', error instanceof Error ? error.message : 'unknown');
      return null;
    });
    const scanned = await scanDueWatches({ limit: 3, budgetMs: 220_000, afterScan: (watchId, since) => draftPostsForNewlyFlagged(watchId, since) });
    return noStoreJson({ ...scanned, mailboxes });
  } catch (error) {
    console.error('[cron/watches] failed', error instanceof Error ? error.message : 'unknown');
    return NextResponse.json({ error: 'Watch scan unavailable.' }, { status: 503 });
  }
}
