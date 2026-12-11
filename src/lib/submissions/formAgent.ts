import { z } from 'zod';
import { radioChoiceProblem, type PublicForm, type PublicSubmissionInput } from './publicForm';
export { radioChoiceProblem };
import { safeReceiptLink, type ReceiptInspection } from './receiptInspection';

const index = z.number().int().min(0).max(100);
const reason = z.string().min(1).max(600);
/** Models select observed controls and approved source values. They cannot supply selectors, URLs or invented values. */
export const formDecisionSchema = z.discriminatedUnion('action', [
    z.object({ action: z.literal('inspect_receipt'), link: index, reason }).strict(),
    z.object({ action: z.literal('account'), mode: z.enum(['register', 'sign_in']), form: index, button: index, reason }).strict(),
    z.object({ action: z.literal('open_account'), link: index, reason }).strict(),
    z.object({ action: z.literal('verify_account'), form: index.optional(), button: index.optional(), field: index.optional(), reason }).strict(),
    z.object({ action: z.literal('continue_flow'), form: index, reason }).strict(),
    z.object({ action: z.literal('advance'), form: index, button: index, mappings: z.array(z.object({ field: index, source: index, option: index.optional() }).strict()).max(40), reason }).strict(),
    z.object({ action: z.literal('inspect'), form: index, field: index, source: index.optional(), search: z.string().max(100).optional(), reason }).strict(),
    z.object({ action: z.literal('choose'), form: index, field: index, option: index, reason }).strict(),
    z.object({ action: z.literal('wait'), reason }).strict(),
    z.object({ action: z.literal('handoff'), reason }).strict(),
]);
export type FormDecision = z.infer<typeof formDecisionSchema>;
export interface FormObservation {
    step: number;
    url: string;
    title: string;
    headings: string[];
    alerts: string[];
    blockers: string[];
    forms: PublicForm[];
    feedback?: string;
    receiptCheck?: ReceiptInspection;
    controlResult?: { action: 'inspect' | 'choose'; form: number; field: number; verified: boolean; searched?: boolean };
    /** A send reached a different form, without confirming receipt. Review it before taking any action. */
    continuation?: { afterStep: number; button: string; candidateForms: number[] };
    account?: { enabled: boolean; managed?: boolean; required?: boolean; requirement?: string; verificationPending?: boolean; signedIn?: boolean; emailVerified?: boolean; links: { label: string; url: string }[]; receipt?: import('./accountFlow').DirectoryAccountReceipt };
}
/** Validate meaning against the exact bounded observation shown to the model, before any browser call. */
export function validateFormDecision(action: FormDecision, observation: FormObservation, input: PublicSubmissionInput): string | null {
    if (action.action === 'wait' || action.action === 'handoff') return null;
    if (observation.receiptCheck) {
        const link = action.action === 'inspect_receipt' ? observation.receiptCheck.links[action.link] : undefined;
        return link && safeReceiptLink(link.url, new URL(input.url).origin) ? null : 'Only inspect an observed account/listing link or hand off while checking an earlier submission. Do not send another form.';
    }
    if (action.action === 'inspect_receipt') return 'No submission receipt inspection is active.';
    if (action.action === 'open_account') return input.accountAccess && observation.account?.enabled && observation.account.links[action.link] ? null : 'Choose an observed account link on this directory.';
    if (action.action === 'verify_account') {
        if (!input.accountAccess || !observation.account?.verificationPending) return 'The site has not requested verification through this job’s submission inbox.';
        if (action.form === undefined && action.button === undefined && action.field === undefined) return null;
        const form = observation.forms[action.form ?? -1], field = form?.fields[action.field ?? -1];
        return form?.buttons?.[action.button ?? -1] && field && ['text', 'number'].includes(field.type) && /code|otp|pin/i.test(`${field.name} ${field.label}`) ? null : 'Choose the observed email verification code field and button, or omit all form indexes for a verification link.';
    }
    if (action.action === 'account') {
        const form = observation.forms[action.form];
        return input.accountAccess && observation.account?.enabled && form?.buttons?.[action.button] ? null : 'Account access requires an observed form and the job’s connected submission inbox.';
    }
    if (observation.account?.required && !(['inspect','choose'].includes(action.action) && input.accountAccess)) return 'The directory requires account access before this listing can continue. Use an observed account link or account form, or hand off; do not repeat the listing action.';
    if (observation.continuation) {
        if (action.action !== 'continue_flow') return 'First review whether the new form continues this same listing. Use continue_flow or handoff; do not send or fill it yet.';
        if (!observation.continuation.candidateForms.includes(action.form) || !observation.forms[action.form]) return 'Choose one of the observed new continuation forms, never the previous submission form.';
        return null;
    }
    if (action.action === 'continue_flow') return 'There is no new submission step awaiting continuation review.';
    const form = observation.forms[action.form];
    if (!form) return 'Choose a form index shown in this observation.';
    const sources = formSources(input);
    if (action.action === 'advance') {
        if (!form.buttons?.[action.button]) return 'Choose a button index shown in this form.';
        const used = new Set<number>();
        for (const mapping of action.mappings) {
            const field = form.fields[mapping.field];
            if (!field || !sources[mapping.source] || used.has(mapping.field)) return 'A mapping used a missing or duplicate field/source. Use observed field indexes and approved source indexes once per field.';
            used.add(mapping.field);
            if (field.type === 'combobox') return `Open and choose an observed option in ${field.label}; do not map text into a dynamic picker.`;
            if (mapping.option !== undefined && (field.type !== 'select' || !field.options[mapping.option])) return `Use an observed native-select option for ${field.label}.`;
        }
        return null;
    }
    const field = form.fields[action.field];
    if (action.action === 'choose' && field?.type === 'radio') return radioChoiceProblem(field);
    if (!field || !['combobox','select'].includes(field.type)) return 'Choose the field index of an observed picker, native select or radio button.';
    if (action.action === 'inspect') {
        if (field.type === 'select') return `${field.label}: native options are already visible; choose an observed option.`;
        if (action.search?.trim() && (action.source === undefined || !sources[action.source]?.value.toLowerCase().includes(action.search.trim().toLowerCase()))) return `${field.label}: search text must be part of the supplied approved source.`;
        return null;
    }
    if (!field.options[action.option]) return `${field.label}: option ${action.option} was not shown. ${field.options.length ? `Choose an index from 0 to ${field.options.length-1}.` : 'Inspect/search this picker first; no options are visible.'}`;
    if (/^(?:add|create|suggest)\s+(?:a\s+)?new\b/i.test(field.options[action.option].label)) return `${field.label}: creating a new directory category or product is not a verified existing choice. Search for an existing option or hand off.`;
    return null;
}
export function formSources(input: PublicSubmissionInput) {
    return [{ label: 'Company name', value: input.companyName }, { label: 'Website', value: input.targetUrl }, { label: 'Description', value: input.description }, ...input.fields, ...(input.contactEmail?[{label:'Submission email (job setting)',value:input.contactEmail}]:[])];
}
export type GuidedSubmissionReply =
    | { state: 'waiting'; sessionId: string; revision: number; observation: FormObservation }
    | { state: 'running'; sessionId: string; revision: number }
    | { state: 'finished'; result: import('./publicForm').PublicSubmissionResult };
