import { z } from 'zod';

/** Job-owned identity. Inbox credentials stay in the existing mail connection. */
export const submissionContactSchema = z.object({
    email: z.string().trim().toLowerCase().email('Enter a valid submission email.').max(320),
    inboxKind: z.enum(['mail', 'watch']),
    inboxId: z.string().regex(/^[a-f\d]{24}$/i, 'Choose a connected inbox.'),
}).strict();
export type SubmissionContact = z.infer<typeof submissionContactSchema>;
export interface SubmissionInbox {
    id: string;
    kind: SubmissionContact['inboxKind'];
    email: string;
    label: string;
    connected: boolean;
    companyId?: string;
}
const emailLabel = (label: string) => /\be[\s-]?mail\b/i.test(label.replace(/([a-z])([A-Z])/g, '$1 $2').replaceAll('_', ' '));
/** A manager's saved address takes precedence over old research, including differently labeled email fields. */
export function submissionContactFields(fields: { label: string; value: string }[], email?: string) {
    if (!email) return fields;
    const next = fields.map(field => emailLabel(field.label) ? { ...field, value: email } : field);
    return next.some(field => emailLabel(field.label)) ? next : [...next, { label: 'Contact email', value: email }];
}

/** Errors a person fixes in the job's submission email & inbox settings, not in a chat. */
export const SUBMISSION_INBOX_ERRORS = {
    missing: 'Set a submission email and connect its replies inbox in this job’s Settings.',
    personal: 'Personal Comms email cannot be used by shared work. Connect an automation inbox in Settings.',
    unavailable: 'The selected submission inbox is unavailable for this company. Choose or connect an inbox in Settings.',
    reconnect: 'Reconnect the submission inbox before submitting. Your saved email has been kept.',
} as const;
export function isSubmissionInboxError(message: string | null | undefined): boolean {
    const text = message?.trim();
    return !!text && Object.values(SUBMISSION_INBOX_ERRORS).some(known => text.includes(known));
}
