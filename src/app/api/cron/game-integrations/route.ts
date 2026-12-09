import { timingSafeEqual } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import connectDB from '@/lib/db/mongodb';
import { runDueIntegrations } from '@/lib/gameIntegrator/service';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 800;

/** Works one queued game per enabled website. The site's queue decides what is waiting. */
export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET?.trim();
  const actual = Buffer.from(request.headers.get('authorization') ?? '');
  const expected = Buffer.from(`Bearer ${secret ?? ''}`);
  if (!secret || actual.length !== expected.length || !timingSafeEqual(actual, expected)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  try {
    await connectDB();
    const runs = await runDueIntegrations();
    return NextResponse.json({ runs }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('[cron/game-integrations] failed', error instanceof Error ? error.message : 'unknown');
    return NextResponse.json({ error: 'Game integrations unavailable.' }, { status: 503 });
  }
}
