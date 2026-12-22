import { NextRequest, NextResponse } from 'next/server';
import connectDB from '@/lib/db/mongodb';
import { executeJobRun } from '@/lib/jobs/jobs';
import { nextQueuedRunId } from '@/lib/jobs/runLifecycle';
import { cronDenied } from '@/lib/security/bearer';

export const dynamic = 'force-dynamic';
export const maxDuration = 800;

/** Starts the next queued job run in a process of its own, so it gets its full time. A finishing run calls this. */
export async function GET(request: NextRequest) {
  const denied = cronDenied(request);
  if (denied) return denied;
  try {
    await connectDB();
    const runId = await nextQueuedRunId();
    if (runId) await executeJobRun(runId);
    return NextResponse.json({ started: runId });
  } catch (error) {
    console.error('[cron/job-queue] failed', error instanceof Error ? error.message : 'unknown');
    return NextResponse.json({ error: 'The job queue could not start the next run.' }, { status: 500 });
  }
}
