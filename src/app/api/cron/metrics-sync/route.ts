import { NextRequest, NextResponse } from 'next/server';
import connectDB from '@/lib/db/mongodb';
import { processMetricSync } from '@/lib/metrics/sync';
import { noStoreJson } from '@/lib/api/noStoreJson';
import { cronDenied } from '@/lib/security/bearer';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 300;

/** Hourly-per-company metric sync. Runs often; each company is only synced when due and unleased. */
export async function GET(request: NextRequest) {
  const denied = cronDenied(request);
  if (denied) return denied;
  try {
    await connectDB();
    return noStoreJson(await processMetricSync({ budgetMs: 240_000 }));
  } catch (error) {
    console.error('[cron/metrics-sync] failed', error instanceof Error ? error.message : 'unknown');
    return NextResponse.json({ error: 'Metric sync unavailable.' }, { status: 503 });
  }
}
