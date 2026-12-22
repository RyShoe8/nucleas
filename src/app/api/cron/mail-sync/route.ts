import { NextRequest, NextResponse } from 'next/server';
import connectDB from '@/lib/db/mongodb';
import { syncDueAccounts } from '@/lib/mail/accounts';
import { noStoreJson } from '@/lib/api/noStoreJson';
import { cronDenied } from '@/lib/security/bearer';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 300;

export async function GET(request: NextRequest) {
  const denied = cronDenied(request);
  if (denied) return denied;
  try {
    await connectDB();
    return noStoreJson(await syncDueAccounts({ olderThanMs: 60_000, limit: 10 }));
  } catch {
    // No message content or tokens in an operational error response.
    return NextResponse.json({ error: 'Mail sync unavailable.' }, { status: 503 });
  }
}
