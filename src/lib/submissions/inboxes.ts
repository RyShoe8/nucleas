import 'server-only';
import { Types } from 'mongoose';
import { WatchMailbox } from '@/lib/models/Watch';
import { submissionContactSchema, SUBMISSION_INBOX_ERRORS, type SubmissionInbox, type SubmissionContact } from './contact';

/** Shared work uses explicitly connected automation inboxes, never personal Comms mailboxes. */
export async function submissionInboxes(organizationId: Types.ObjectId, _companyId: Types.ObjectId): Promise<SubmissionInbox[]> {
    const watches = await WatchMailbox.find({ organizationId }).select('_id emailAddress status').lean();
    return [
        ...watches.map(row => ({ id: String(row._id), kind: 'watch' as const, email: row.emailAddress, label: 'Read-only inbox', connected: row.status === 'connected' })),
    ].sort((a, b) => a.email.localeCompare(b.email));
}
export async function validateSubmissionContact(organizationId: Types.ObjectId, _companyId: Types.ObjectId, raw: unknown): Promise<{ ok: true; contact: SubmissionContact } | { ok: false; error: string }> {
    const parsed = submissionContactSchema.safeParse(raw);
    if (!parsed.success) return { ok: false, error: SUBMISSION_INBOX_ERRORS.missing };
    const contact = parsed.data;
    if (contact.inboxKind === 'mail') return { ok: false, error: SUBMISSION_INBOX_ERRORS.personal };
    const inbox = await WatchMailbox.findOne({ _id: contact.inboxId, organizationId }).select('status').lean();
    if (!inbox) return { ok: false, error: SUBMISSION_INBOX_ERRORS.unavailable };
    const connected = inbox.status === 'connected';
    if (!connected) return { ok: false, error: SUBMISSION_INBOX_ERRORS.reconnect };
    return { ok: true, contact };
}
