import { NextRequest, NextResponse } from 'next/server';
import { requireCompanyViewer } from '@/lib/companies/osRouteContext';
import { canUseMail, listAccounts, MAIL_FORBIDDEN } from '@/lib/mail/accounts';
import { mailCounts } from '@/lib/mail/messages';
import { gmailRedirectUri } from '@/lib/mail/gmailOAuth';
import { noStoreJson } from '@/lib/api/noStoreJson';

export const dynamic = 'force-dynamic';

/** Connected mailboxes (never their tokens) with unread counts, and the counts for each place in Mail. */
export async function GET(request: NextRequest) {
  const viewer = await requireCompanyViewer(request);
  if (viewer instanceof NextResponse) return viewer;
  if (!canUseMail(viewer)) return NextResponse.json({ error: MAIL_FORBIDDEN }, { status: 403 });
  const [accounts, counts] = await Promise.all([listAccounts(viewer), mailCounts(viewer)]);
  return noStoreJson({ accounts, counts, googleConfigured: Boolean((process.env.GOOGLE_MAIL_CLIENT_ID || process.env.GOOGLE_CLIENT_ID) && (process.env.GOOGLE_MAIL_CLIENT_SECRET || process.env.GOOGLE_CLIENT_SECRET)), googleRedirectUri: gmailRedirectUri(request.url) });
}
