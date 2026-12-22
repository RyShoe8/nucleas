import { NextRequest, NextResponse } from 'next/server';
import connectDB from '@/lib/db/mongodb';
import { sweepBuilds } from '@/lib/building/builds';
import { noStoreJson } from '@/lib/api/noStoreJson';
import { cronDenied } from '@/lib/security/bearer';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 300;

/** Starts approved builds still waiting in the queue and times out stuck ones. */
export async function GET(request: NextRequest) {
  const denied = cronDenied(request);
  if (denied) return denied;
  try {
    await connectDB();
    return noStoreJson(await sweepBuilds());
  } catch (error) {
    console.error('[cron/builds] failed', error instanceof Error ? error.message : 'unknown');
    return NextResponse.json({ error: 'Build sweep failed.' }, { status: 500 });
  }
}
