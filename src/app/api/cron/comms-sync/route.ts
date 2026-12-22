import { NextRequest, NextResponse } from 'next/server';
import connectDB from '@/lib/db/mongodb';
import { syncDueSources } from '@/lib/comms/bluesky/sync';
import { noStoreJson } from '@/lib/api/noStoreJson';
import { cronDenied } from '@/lib/security/bearer';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 300;

/** Every 5 minutes: Comms sources not synced in the last 2 minutes, ten at a time. */
export async function GET(request: NextRequest) {
  const denied = cronDenied(request);
  if (denied) return denied;
  try {
    await connectDB();
    return noStoreJson(await syncDueSources({ olderThanMs: 120_000, limit: 10 }));
  } catch {
    // No message content or credentials in an operational error response.
    return NextResponse.json({ error: 'Comms sync unavailable.' }, { status: 503 });
  }
}
