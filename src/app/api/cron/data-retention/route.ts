import { NextRequest, NextResponse } from 'next/server';
import connectDB from '@/lib/db/mongodb';
import { runDataRetention } from '@/lib/cleanup/runDataRetention';
import { cronDenied } from '@/lib/security/bearer';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

export async function GET(request: NextRequest) {
  const denied = cronDenied(request);
  if (denied) return denied;

  try {
    await connectDB();
    const summary = await runDataRetention();
    return NextResponse.json({ ok: true, ...summary });
  } catch (error) {
    console.error('[cron data-retention]', error);
    return NextResponse.json({ error: 'Cron retention failed' }, { status: 500 });
  }
}
