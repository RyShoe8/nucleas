import { timingSafeEqual } from 'node:crypto';
import { put } from '@vercel/blob';
import { NextRequest, NextResponse } from 'next/server';
import { isSignatureScreenshot, SIGNATURE_SCREENSHOT_PATH } from '@/lib/jobs/signatureOutreach';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** The VPS research worker has no Blob token, so it hands signature screenshots to the app to store. */
export async function POST(request: NextRequest) {
  const secret = process.env.CRON_SECRET?.trim();
  const actual = Buffer.from(request.headers.get('authorization') ?? '');
  const expected = Buffer.from(`Bearer ${secret ?? ''}`);
  if (!secret || actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const path = request.nextUrl.searchParams.get('path') ?? '';
  const bytes = Buffer.from(await request.arrayBuffer());
  if (!SIGNATURE_SCREENSHOT_PATH.test(path) || !isSignatureScreenshot(bytes)) {
    return NextResponse.json({ error: 'Invalid screenshot' }, { status: 400 });
  }
  try {
    const { url } = await put(path, bytes, { access: 'public', contentType: 'image/jpeg', addRandomSuffix: true });
    return NextResponse.json({ url }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('[signature-screenshot] upload failed', error instanceof Error ? error.message : 'unknown');
    return NextResponse.json({ error: 'Upload failed' }, { status: 502 });
  }
}
