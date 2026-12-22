import { NextRequest, NextResponse } from 'next/server';
import { Types } from 'mongoose';
import { z } from 'zod';
import { requireCompanyViewer } from '@/lib/companies/osRouteContext';
import { workingInboxes } from '@/lib/comms/inboxes';
import { CommsConversation } from '@/lib/models/Comms';
import { MailAccount, MailMessage } from '@/lib/models/Mail';
import { mailFilterFor } from '@/lib/mail/visibility';
import { canUseMail } from '@/lib/mail/accounts';
import { objectIdSchema } from '@nucleas/ai-contracts';

const bodySchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('social'), id: objectIdSchema, through: z.string().datetime() }),
  z.object({ type: z.literal('email'), accountId: objectIdSchema, threadId: z.string().min(1).max(200), through: z.string().datetime() }),
]);

/** Personal acknowledgement only: never marks a shared conversation answered or email read. */
export async function POST(request: NextRequest) {
  const viewer = await requireCompanyViewer(request);
  if (viewer instanceof NextResponse) return viewer;
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: 'Invalid dismissal.' }, { status: 400 });
  const body = parsed.data;
  const through = new Date(Math.min(Date.parse(body.through), Date.now()));
  const field = `needsDismissed.${new Types.ObjectId(viewer.userId)}`;
  if (body.type === 'social') {
    const inboxes = await workingInboxes(viewer);
    const result = await CommsConversation.updateOne({
      _id: new Types.ObjectId(body.id), organizationId: viewer.organizationId,
      inboxId: { $in: inboxes.map(i => i._id) },
    }, { $max: { [field]: through } });
    if (!result.matchedCount) return NextResponse.json({ error: 'Conversation not found.' }, { status: 404 });
  } else {
    if (!canUseMail(viewer)) return NextResponse.json({ error: 'Mailbox not available.' }, { status: 403 });
    const account = await MailAccount.exists({ ...(await mailFilterFor(viewer)), _id: new Types.ObjectId(body.accountId) });
    if (!account) return NextResponse.json({ error: 'Mailbox not found.' }, { status: 404 });
    await MailMessage.updateMany({ organizationId: viewer.organizationId, accountId: account._id, threadId: body.threadId, internalDate: { $lte: through } }, { $max: { [field]: through } });
  }
  return NextResponse.json({ ok: true });
}
