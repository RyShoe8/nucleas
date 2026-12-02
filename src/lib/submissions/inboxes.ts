import 'server-only';
import { Types } from 'mongoose';
import { WatchMailbox } from '@/lib/models/Watch';
import { submissionContactSchema, type SubmissionInbox, type SubmissionContact } from './contact';

/** Shared work uses explicitly connected automation inboxes, never personal Comms mailboxes. */
export async function submissionInboxes(organizationId: Types.ObjectId, _companyId: Types.ObjectId): Promise<SubmissionInbox[]> {
    const watches = await WatchMailbox.find({ organizationId }).select('_id emailAddress status').lean();
    return [
        ...watches.map(row => ({ id: String(row._id), kind: 'watch' as const, email: row.emailAddress, label: 'Read-only inbox', connected: row.status === 'connected' })),
    ].sort((a, b) => a.email.localeCompare(b.email));
}
export async function validateSubmissionContact(organizationId: Types.ObjectId, _companyId: Types.ObjectId, raw: unknown): Promise<{ ok: true; contact: SubmissionContact } | { ok: false; error: string }> {
    const parsed = submissionContactSchema.safeParse(raw);
    if (!parsed.success) return { ok: false, error: 'Set a submission email and connect its replies inbox in this job’s Settings.' };
    const contact = parsed.data;
    if (contact.inboxKind === 'mail') return { ok: false, error: 'Personal Comms email cannot be used by shared work. Connect an automation inbox in Settings.' };
    const inbox = await WatchMailbox.findOne({ _id: contact.inboxId, organizationId }).select('status').lean();
    if (!inbox) return { ok: false, error: 'The selected submission inbox is unavailable for this company. Choose or connect an inbox in Settings.' };
    const connected = inbox.status === 'connected';
    if (!connected) return { ok: false, error: 'Reconnect the submission inbox before submitting. Your saved email has been kept.' };
    return { ok: true, contact };
}
