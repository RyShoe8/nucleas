import { NextRequest, NextResponse } from 'next/server';
import connectDB from '@/lib/db/mongodb';
import { runDueIntegrations } from '@/lib/gameIntegrator/service';
import { noStoreJson } from '@/lib/api/noStoreJson';
import { cronDenied } from '@/lib/security/bearer';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 800;

/** Works one queued game per enabled website. The site's queue decides what is waiting. */
export async function GET(request: NextRequest) {
  const denied = cronDenied(request);
  if (denied) return denied;
  try {
    await connectDB();
    const runs = await runDueIntegrations();
    return noStoreJson({ runs });
  } catch (error) {
    console.error('[cron/game-integrations] failed', error instanceof Error ? error.message : 'unknown');
    return NextResponse.json({ error: 'Game integrations unavailable.' }, { status: 503 });
  }
}
