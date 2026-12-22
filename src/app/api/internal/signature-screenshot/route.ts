import { put } from '@vercel/blob';
import { NextRequest, NextResponse } from 'next/server';
import { isSignatureScreenshot, SIGNATURE_SCREENSHOT_PATH } from '@/lib/jobs/signatureOutreach';
import { cronDenied } from '@/lib/security/bearer';
import { noStoreJson } from '@/lib/api/noStoreJson';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** The VPS research worker has no Blob token, so it hands signature screenshots to the app to store. */
export async function POST(request: NextRequest) {
  const denied = cronDenied(request);
  if (denied) return denied;
  const path = request.nextUrl.searchParams.get('path') ?? '';
  const bytes = Buffer.from(await request.arrayBuffer());
  if (!SIGNATURE_SCREENSHOT_PATH.test(path) || !isSignatureScreenshot(bytes)) {
    return NextResponse.json({ error: 'Invalid screenshot' }, { status: 400 });
  }
  try {
    const { url } = await put(path, bytes, { access: 'public', contentType: 'image/jpeg', addRandomSuffix: true });
    return noStoreJson({ url });
  } catch (error) {
    console.error('[signature-screenshot] upload failed', error instanceof Error ? error.message : 'unknown');
    return NextResponse.json({ error: 'Upload failed' }, { status: 502 });
  }
}
