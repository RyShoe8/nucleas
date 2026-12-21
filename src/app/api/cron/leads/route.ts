import { timingSafeEqual } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import connectDB from '@/lib/db/mongodb';
import { stockLeads } from '@/lib/jobs/leadStock';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 800;

/** Checks a few saved leads for each recurring link and spotlight job. Its own cron, so slow pages never hold up due runs. */
export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET?.trim();
  const actual = Buffer.from(request.headers.get('authorization') ?? '');
  const expected = Buffer.from(`Bearer ${secret ?? ''}`);
  if (!secret || actual.length !== expected.length || !timingSafeEqual(actual, expected)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  try {
    await connectDB();
    return NextResponse.json(await stockLeads(), { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('[cron/leads] failed', error instanceof Error ? error.message : 'unknown');
    return NextResponse.json({ error: 'Lead checks unavailable.' }, { status: 503 });
  }
}
