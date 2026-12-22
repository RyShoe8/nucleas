import { timingSafeEqual } from 'node:crypto';
import { NextResponse } from 'next/server';

/** True when the request carries `Bearer <secret>`. A missing secret never matches. */
export function hasBearer(request: Request, secret: string | undefined): boolean {
  if (!secret) return false;
  const actual = Buffer.from(request.headers.get('authorization') ?? '');
  const expected = Buffer.from(`Bearer ${secret}`);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

/** The 401 a cron route returns when Vercel's cron secret is missing or wrong, else null. */
export function cronDenied(request: Request): NextResponse | null {
  return hasBearer(request, process.env.CRON_SECRET?.trim()) ? null : NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
}
