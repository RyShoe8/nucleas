import { timingSafeEqual } from 'node:crypto';
import { after, NextRequest, NextResponse } from 'next/server';
import { WorkResponsibility } from '@/lib/models/WorkResponsibility';
import { advanceResponsibility } from '@/lib/work/responsibilities';
import connectDB from '@/lib/db/mongodb';
import { expireUnknownHolds, reconcileRecordedHolds } from '@/lib/ai/control/reservationReview';
import { resumeBudgetWaitingPlan, claimDueJobRuns, executeJobRun, sweepJobs } from '@/lib/jobs/jobs';
import { nextQueuedRunId } from '@/lib/jobs/runLifecycle';
import { reconcileResearchQueue } from '@/lib/redis/jobQueue';
import { runQueuedModelChecks } from '@/lib/ai/engine/modelChecks';
import { recoverPendingLinkResults, verifyDueLinkOpportunities } from '@/lib/jobs/linkOpportunities';
import { processPropertyOverviewQueue } from '@/lib/propertyOverview/crawler';
import { recoverStuckDeliveries } from '@/lib/publishing/engine';
import { processLinkSubmissions } from '@/lib/jobs/linkSubmissionService';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 800;

/** Fails job runs and designs that have been stuck too long, and finishes any queued free-model checks. */
export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET?.trim();
  const actual = Buffer.from(request.headers.get('authorization') ?? '');
  const expected = Buffer.from(`Bearer ${secret ?? ''}`);
  if (!secret || actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  try {
    await connectDB();
    await reconcileResearchQueue();
    const settledHolds = await reconcileRecordedHolds().catch(error => {
      console.error('[cron/jobs] reservation reconciliation failed', error);
      return null;
    });
    const expiredHolds = await expireUnknownHolds().catch(error => {
      console.error('[cron/jobs] reservation expiry failed', error);
      return null;
    });
    after(() => resumeBudgetWaitingPlan());
    after(async()=>{
      const {advanceTeams}=await import('@/lib/work/teamBatch');
      await advanceTeams();
    });
    const swept = await sweepJobs();
    const postsRecovered = await recoverStuckDeliveries();
    const responsibility = await WorkResponsibility.findOne({ status: { $in: ['active', 'monitoring'] }, $and: [{ $or: [{ leaseExpiresAt: { $exists: false } }, { leaseExpiresAt: { $lte: new Date() } }] }, { $or: [{ nextCheckAt: { $exists: false } }, { nextCheckAt: { $lte: new Date() } }] }] }).sort({ updatedAt: 1 }).select('_id').lean();
    if (responsibility) after(() => advanceResponsibility(String(responsibility._id)));
    const scheduledRunIds = await claimDueJobRuns(new Date(), 2);
    // A finishing run wakes the next queued one. This is the safety net in case that request was lost.
    const queuedRunId = await nextQueuedRunId();
    await Promise.all([...scheduledRunIds, ...(queuedRunId ? [queuedRunId] : [])].map((id) => executeJobRun(id)));
    await recoverPendingLinkResults();
    const linksVerified = await verifyDueLinkOpportunities(new Date(), 10);
    const linkSubmissions = await processLinkSubmissions(2);
    const propertyOverviewQueue = await processPropertyOverviewQueue();
    const checks = await runQueuedModelChecks({ budgetMs: 240_000 });
    return NextResponse.json({ ...swept, settledHolds, expiredHolds, postsRecovered, scheduledRuns: scheduledRunIds.length, linksVerified, linkSubmissions, propertyOverviewQueue, modelChecks: checks }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('[cron/jobs] failed', error instanceof Error ? error.message : 'unknown');
    return NextResponse.json({ error: 'Job sweep failed.' }, { status: 500 });
  }
}
