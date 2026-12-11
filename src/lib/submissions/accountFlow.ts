import { z } from 'zod';
import { preparePublicForm, type PublicForm, type PublicSubmissionInput } from './publicForm';

export type DirectoryAccountMode = 'register' | 'sign_in';
export interface DirectoryAccountReceipt {
    email: string;
    origin: string;
    status: 'registration_sent' | 'verification_pending' | 'verified' | 'signed_in' | 'needs_attention';
    passwordManaged: boolean;
}
/** This channel is supplied by server code, never by a model, and is never returned in observations. */
export const accountSecretSchema = z.object({
    credentials: z.object({ email: z.string().email().max(320), password: z.string().min(20).max(128) }).strict().optional(),
    verification: z.discriminatedUnion('kind', [
        z.object({ kind: z.literal('link'), url: z.string().url().max(4096) }).strict(),
        z.object({ kind: z.literal('code'), code: z.string().regex(/^[a-zA-Z0-9]{4,12}$/) }).strict(),
    ]).optional(),
}).strict();
export type AccountSecret = z.infer<typeof accountSecretSchema>;
export const accountBlocker = (text: string) => /^(?:The|This) page requires (?:a login or account creation|sign-in or account creation)\.$/.test(text);

export function accountFormMode(form: PublicForm): DirectoryAccountMode | null {
    const buttons = (form.buttons ?? []).filter(button => button.selector === form.button).map(button => button.label).join(' ');
    if (/reset|forgot|change.{0,15}password|delete|close account/i.test(buttons + ' ' + form.action)) return null;
    if (/\b(?:sign ?up|register|create (?:an? )?account|join (?:now|free))\b/i.test(buttons)) return 'register';
    if(form.fields.some(field=>field.type==='password') && /\b(?:creates? your account|create (?:an? )?account)\b/i.test(form.text) && /continue|review/i.test(buttons))return 'register';
    if (/\b(?:sign ?in|log ?in)\b/i.test(buttons)) return 'sign_in';
    return null;
}

export function prepareAccountForm(form: PublicForm, input: PublicSubmissionInput, mode: DirectoryAccountMode, credentials: NonNullable<AccountSecret['credentials']>) {
    const problems: string[] = [];
    if (!input.accountAccess || !input.contactEmail || credentials.email !== input.contactEmail) problems.push('Account access requires this job’s connected submission email.');
    if (accountFormMode(form) !== mode || form.method !== 'post') problems.push('Use the observed account form and its POST button.');
    const passwordFields = form.fields.filter(field => field.type === 'password');
    const isEmail = (field: PublicForm['fields'][number]) => field.type === 'email' || /\be-?mail\b/i.test(`${field.label} ${field.name}`);
    const isUsername = (field: PublicForm['fields'][number]) => !isEmail(field) && field.type !== 'password' && /\b(?:user ?name|login|handle)\b/i.test(`${field.label} ${field.name}`.replace(/([a-z])([A-Z])/g, '$1 $2').replaceAll('_', ' '));
    // A username next to a separate email field gets a handle made from the company name (sideprojects.net asks for both).
    const separateEmail = form.fields.some(isEmail);
    const emailFields = form.fields.filter(field => isEmail(field) || !separateEmail && isUsername(field));
    const handle = input.companyName.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '').slice(0, 20) || 'listing';
    const usernameFields = separateEmail ? form.fields.filter(isUsername) : [];
    if (!emailFields.length) problems.push('No account email field was identified.');
    if (passwordFields.length > (mode === 'register' ? 2 : 1)) problems.push('This account form has unsupported password controls.');
    const safeForm = { ...form, step: 'continue' as const, blocked: form.blocked.filter(reason => !accountBlocker(reason)), fields: form.fields.filter(field => field.type !== 'password') };
    const prepared = preparePublicForm(safeForm, input, { websiteVerified: true, freeConfirmed: true, mappedValues: Object.fromEntries([...emailFields.map(field => [field.selector, credentials.email]), ...usernameFields.map(field => [field.selector, handle])]) });
    return { ...prepared, problems: [...problems, ...prepared.problems], values: [...prepared.values, ...passwordFields.map(field => ({ selector: field.selector, label: field.label, name: field.name, type: field.type, value: credentials.password }))] };
}

export function safeAccountLink(raw: string, origin: string): boolean {
    try { const url = new URL(raw); return url.origin === origin && !url.username && !url.password && !/reset|password|delete|unsubscribe|checkout|billing|payment/i.test(url.pathname); } catch { return false; }
}
