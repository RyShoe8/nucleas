import { Types } from 'mongoose';
import type { CompanyViewer } from '@/lib/companies/companyProfile';

export const MAIL_FORBIDDEN = 'Sign in to use your personal email.';
export const canUseMail = (viewer: CompanyViewer) => Boolean(viewer.userId && Types.ObjectId.isValid(viewer.userId));
/** Company labels do not share a mailbox. Even administrators must be its owner. */
export const ownedMailFilter = (viewer: Pick<CompanyViewer, 'organizationId' | 'userId'>) => ({
  organizationId: viewer.organizationId, createdByUserId: new Types.ObjectId(viewer.userId),
});
