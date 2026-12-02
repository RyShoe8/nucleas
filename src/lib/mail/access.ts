import { Types } from 'mongoose';
import type { CompanyViewer } from '@/lib/companies/companyProfile';

export const MAIL_FORBIDDEN = 'Sign in to use your personal email.';
export const canUseMail = (viewer: CompanyViewer) => Boolean(viewer.userId && Types.ObjectId.isValid(viewer.userId));
/** Company labels do not share a mailbox. Even administrators must be its owner. */
export const ownedMailFilter = (viewer: Pick<CompanyViewer, 'organizationId' | 'userId'>) => ({
  organizationId: viewer.organizationId, createdByUserId: new Types.ObjectId(viewer.userId),
});

/**
 * Mailboxes the viewer may read and answer: their own, plus Team mailboxes of companies they work on. Only the owner
 * renames, removes or reconnects a mailbox (ownedMailFilter).
 */
export const readableMailFilter = (viewer: Pick<CompanyViewer, 'organizationId' | 'userId'>, companyIds: string[]) => ({
  organizationId: viewer.organizationId,
  $or: [
    { createdByUserId: new Types.ObjectId(viewer.userId) },
    { visibility: 'team', companyId: { $in: companyIds.filter((id) => Types.ObjectId.isValid(id)).map((id) => new Types.ObjectId(id)) } },
  ],
});
