import { NextRequest, NextResponse } from 'next/server';
import connectDB from '@/lib/db/mongodb';
import { stockLeads } from '@/lib/jobs/leadStock';
import { noStoreJson } from '@/lib/api/noStoreJson';
import { cronDenied } from '@/lib/security/bearer';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 800;

/** Checks a few saved leads for each recurring link and spotlight job. Its own cron, so slow pages never hold up due runs. */
export async function GET(request: NextRequest) {
  const denied = cronDenied(request);
  if (denied) return denied;
  try {
    await connectDB();
    return noStoreJson(await stockLeads());
  } catch (error) {
    console.error('[cron/leads] failed', error instanceof Error ? error.message : 'unknown');
    return NextResponse.json({ error: 'Lead checks unavailable.' }, { status: 503 });
  }
}
