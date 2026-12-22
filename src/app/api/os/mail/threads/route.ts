import { NextRequest, NextResponse } from 'next/server';
import { requireCompanyViewer } from '@/lib/companies/osRouteContext';
import { canUseMail, MAIL_FORBIDDEN } from '@/lib/mail/accounts';
import { listThreads, type MailView } from '@/lib/mail/messages';
import { noStoreJson } from '@/lib/api/noStoreJson';

export const dynamic = 'force-dynamic';
const VIEWS: MailView[] = ['inbox', 'unread', 'starred', 'sent', 'all', 'updates', 'promotions', 'suspicious', 'spam'];

/** Conversations: ?view=&accountId=&companyId=&q=&before=&limit= */
export async function GET(request: NextRequest) {
  const viewer = await requireCompanyViewer(request);
  if (viewer instanceof NextResponse) return viewer;
  if (!canUseMail(viewer)) return NextResponse.json({ error: MAIL_FORBIDDEN }, { status: 403 });
  const p = request.nextUrl.searchParams;
  const view = (VIEWS as string[]).includes(p.get('view') ?? '') ? (p.get('view') as MailView) : 'inbox';
  const threads = await listThreads(viewer, {
    view,
    needsUserId: p.get('needs') === '1' ? viewer.userId : undefined,
    accountId: p.get('accountId') ?? undefined,
    companyId: p.get('companyId') ?? undefined,
    q: p.get('q') ?? undefined,
    before: p.get('before') ?? undefined,
    limit: Number(p.get('limit')) || 50,
  });
  return noStoreJson({ threads });
}
