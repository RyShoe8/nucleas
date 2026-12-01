import 'server-only';
import { Types } from 'mongoose';
import { MailAccount } from '@/lib/models/Mail';
import { WatchMailbox } from '@/lib/models/Watch';
import { submissionContactSchema, type SubmissionInbox, type SubmissionContact } from './contact';

/** Both existing inbox systems are usable; never copy or return their credentials. */
export async function submissionInboxes(organizationId: Types.ObjectId, companyId: Types.ObjectId): Promise<SubmissionInbox[]> {
    const [mail, watches] = await Promise.all([
        MailAccount.find({ organizationId, $or: [{ companyId }, { companyId: null }] }).select('_id emailAddress label needsReauth companyId').lean(),
        WatchMailbox.find({ organizationId }).select('_id emailAddress status').lean(),
    ]);
    return [
        ...mail.map(row => ({ id: String(row._id), kind: 'mail' as const, email: row.emailAddress, label: row.label || 'Mail', connected: !row.needsReauth, ...(row.companyId ? { companyId: String(row.companyId) } : {}) })),
        ...watches.map(row => ({ id: String(row._id), kind: 'watch' as const, email: row.emailAddress, label: 'Read-only inbox', connected: row.status === 'connected' })),
    ].sort((a, b) => a.email.localeCompare(b.email));
}
export async function validateSubmissionContact(organizationId: Types.ObjectId, companyId: Types.ObjectId, raw: unknown): Promise<{ ok: true; contact: SubmissionContact } | { ok: false; error: string }> {
    const parsed = submissionContactSchema.safeParse(raw);
    if (!parsed.success) return { ok: false, error: 'Set a submission email and connect its replies inbox in this job’s Settings.' };
    const contact = parsed.data;
    const inbox = contact.inboxKind === 'mail'
        ? await MailAccount.findOne({ _id: contact.inboxId, organizationId, $or: [{ companyId }, { companyId: null }] }).select('needsReauth').lean()
        : await WatchMailbox.findOne({ _id: contact.inboxId, organizationId }).select('status').lean();
    if (!inbox) return { ok: false, error: 'The selected submission inbox is unavailable for this company. Choose or connect an inbox in Settings.' };
    const connected = contact.inboxKind === 'mail' ? !('needsReauth' in inbox && inbox.needsReauth) : 'status' in inbox && inbox.status === 'connected';
    if (!connected) return { ok: false, error: 'Reconnect the submission inbox before submitting. Your saved email has been kept.' };
    return { ok: true, contact };
}
