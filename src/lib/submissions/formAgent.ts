import { z } from 'zod';
import { preparePublicForm, unsafeMenuOption, radioChoiceProblem, type PublicForm, type PublicSubmissionInput } from './publicForm';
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
    z.object({ action: z.literal('advance'), form: index, button: index, mappings: z.array(z.union([
        z.object({ field: index, source: index, option: index.optional() }).strict(),
        // Short text written from the approved sources for a question they do not answer word for word (headline, tags, pitch).
        z.object({ field: index, text: z.string().min(1).max(1500) }).strict(),
    ])).max(40), reason }).strict(),
    z.object({ action: z.literal('click'), element: index, reason }).strict(),
    z.object({ action: z.literal('fill_known'), form:index, fields:z.array(index).min(1).max(6), reason }).strict(),
    z.object({ action: z.literal('prefill'), form:index, field:index, reason }).strict(),
    z.object({ action: z.literal('inspect'), form: index, field: index, source: index.optional(), search: z.string().max(100).optional(), offset:z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).optional(), reason }).strict(),
    z.object({ action: z.literal('choose'), form: index, field: index, option: index, reason }).strict(),
    z.object({ action: z.literal('wait'), reason }).strict(),
    z.object({ action: z.literal('handoff'), reason }).strict(),
]);
export type FormDecision = z.infer<typeof formDecisionSchema>;
export interface FormObservation {
    /** A worker that independently validates and re-reads every public field. */
    exactFill?: boolean;
    step: number;
    url: string;
    title: string;
    headings: string[];
    alerts: string[];
    blockers: string[];
    forms: PublicForm[];
    feedback?: string;
    receiptCheck?: ReceiptInspection;
    controlResult?: { action: 'inspect' | 'choose' | 'click'; form?: number; field?: number; element?: number; verified: boolean; searched?: boolean; search?: string; closest?: number };
    /** Numbered clickable page elements found from layout (custom widgets, tiles, tabs, show-more), outside the listed form controls. */
    elements?: { index: number; label: string; role: string; state?: string }[];
    /** A send reached a different form, without confirming receipt. Review it before taking any action. */
    continuation?: { afterStep: number; button: string; candidateForms: number[] };
    account?: { enabled: boolean; managed?: boolean; required?: boolean; requirement?: string; verificationPending?: boolean; signedIn?: boolean; emailVerified?: boolean; links: { label: string; url: string }[]; receipt?: import('./accountFlow').DirectoryAccountReceipt };
}
// Resolve the approved value locally, independently on both sides of the worker boundary.
export function recoverableField(o:FormObservation,input:PublicSubmissionInput,i:number,j:number){
    const form=o.forms[i],field=form?.fields[j];
    if(!field || !field.required || field.filled || field.selected || field.checked ||
        !['text','url','email','textarea','richtext','select','tel','number','date','time'].includes(field.type) ||
        form.blocked.length || o.blockers.length || o.receiptCheck || o.continuation || o.account?.required ||
        o.account?.verificationPending || o.forms.length!==1 || form.method!=='post' ||
        /password|captcha|secret|verification|consent|payment|checkout|credit card|subscribe|sign in|register/i.test(form.text+' '+field.name+' '+field.label) ||
        form.fields.some(f=>f.type==='password') || !form.fields.some(f=>f.type==='url'||/website|product.?name|company.?name|listing.?description/i.test(f.name)))return;
    try{
        if(new URL(form.action).origin!==new URL(input.url).origin || new URL(o.url).origin!==new URL(input.url).origin)return;
        const prepared=preparePublicForm(form,input,{keepHumanValues:true});
        if(prepared.problems.some(p=>/payment|purchase|subscription|not submit directly|free submission was not/i.test(p)))return;
        const matches=prepared.values.filter(v=>v.selector===field.selector);
        if(matches.length===1 && matches[0].value)return matches[0];
    }catch{return;}
}
// Never let a batched operation carry a value from a model or trigger a submit.
// Independently resolve a unique public fact against both the initial and fresh observations.
export function publicFact(o: FormObservation, input: PublicSubmissionInput, index: number) {
    const field = o.forms[0]?.fields[index];
    if (!o.exactFill || !field || field.question || !['text','url','textarea'].includes(field.type) ||
        o.alerts.length || o.feedback || o.forms[0].fields.some((other,i)=>i!==index && other.name===field.name && other.label===field.label)) return;
    const value = recoverableField(o,input,0,index)?.value;
    if (!value || ![input.companyName,input.targetUrl,input.description].includes(value)) return;
    if (Number(field.constraints?.maxlength)>0 && value.length>Number(field.constraints?.maxlength)) return;
    return value;
}

/** Validate meaning against the exact bounded observation shown to the model, before any browser call. */
export function validateFormDecision(action: FormDecision, observation: FormObservation, input: PublicSubmissionInput): string | null {
    if (action.action === 'wait' || action.action === 'handoff') return null;
    if (observation.receiptCheck) {
        const link = action.action === 'inspect_receipt' ? observation.receiptCheck.links[action.link] : undefined;
        return link && safeReceiptLink(link.url, new URL(input.url).origin) ? null : 'Only inspect an observed account/listing link or hand off while checking an earlier submission. Do not send another form.';
    }
    if (action.action === 'inspect_receipt') return 'No submission receipt inspection is active.';
    if (action.action === 'click') return observation.elements?.[action.element] ? (observation.continuation ? 'First review the new form with continue_flow or handoff.' : null) : 'Choose an element index shown in observation.elements.';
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
    if(action.action==='fill_known') {
        if(action.form!==0 || new Set(action.fields).size!==action.fields.length || action.fields.some(i=>!publicFact(observation,input,i)))
            return 'Only unique approved public details can be filled together.';
        return null;
    }
    if(action.action==='prefill')return recoverableField(observation,input,action.form,action.field)?null:'No approved value for this field.';
    const sources = formSources(input);
    if (action.action === 'advance') {
        if (!form.buttons?.[action.button]) return 'Choose a button index shown in this form.';
        const used = new Set<number>();
        for (const mapping of action.mappings) {
            const field = form.fields[mapping.field];
            if (!field || used.has(mapping.field) || !('text' in mapping) && !sources[mapping.source]) return 'A mapping used a missing or duplicate field/source. Use observed field indexes and approved source indexes once per field.';
            used.add(mapping.field);
            if (field.type === 'combobox') return `Open and choose an observed option in ${field.label}; do not map text into a dynamic picker.`;
            if ('text' in mapping) { const problem = composedTextProblem(mapping.text, field, input); if (problem) return problem; continue; }
            if(mapping.option!==undefined&&field.type==='select'&&field.options[mapping.option]&&unsafeMenuOption(field.options[mapping.option].label))return 'Use a verified free option only.';
            if (mapping.option !== undefined && (field.type !== 'select' || !field.options[mapping.option])) return `Use an observed native-select option for ${field.label}.`;
        }
        return null;
    }
    const field = form.fields[action.field];
    if (action.action === 'choose' && field?.type === 'radio') return radioChoiceProblem(field);
    if (!field || !['combobox','select'].includes(field.type)) return 'Choose the field index of an observed picker, native select or radio button.';
    if (action.action === 'inspect') {
        if (field.type === 'select' && !field.menu) return `${field.label}: this worker can only choose a visible option. Update it to search all choices.`;
        if (action.offset && (!field.menu || action.offset !== field.menu.next || (action.search??'').trim().toLowerCase()!==field.menu.search.trim().toLowerCase())) return 'Use the next offset returned by this menu.';
        if (action.search?.trim() && searchTermProblem(action.search, action.source, input)) return `${field.label}: ${searchTermProblem(action.search, action.source, input)}`;
        return null;
    }
    if (field.type==='select'&&field.filled) return 'Keep the existing selection. Continue with the remaining controls.';
    if (!field.options[action.option]) return `${field.label}: option ${action.option} was not shown. ${field.options.length ? `Choose an index from 0 to ${field.options.length-1}.` : 'Inspect/search this picker first; no options are visible.'}`;
    if (field.type==='select'&&unsafeMenuOption(field.options[action.option].label)) return 'Use a verified free option only.';
    if (/^(?:add|create|suggest)\s+(?:a\s+)?new\b/i.test(field.options[action.option].label)) return `${field.label}: creating a new directory category or product is not a verified existing choice. Search for an existing option or hand off.`;
    return null;
}
/** A picker search is only a lookup, never sent as listing data: part of an approved source, or a plain category word or two. */
export function searchTermProblem(search: string, source: number | undefined, input: PublicSubmissionInput): string | null {
    const term = search.trim();
    if (!term) return null;
    if (source !== undefined && formSources(input)[source]?.value.toLowerCase().includes(term.toLowerCase())) return null;
    return /^[\p{L}][\p{L}\p{N} &'/-]{0,39}$/u.test(term) && term.split(/\s+/).length <= 4 ? null : 'search with part of an approved source, or a plain category word or short phrase (letters only, up to 40 characters).';
}
const URLISH = /https?:\/\/\S+|\bwww\.\S+|[\w.+-]+@[\w-]+\.[\w.]+/gi;
/** Written answers may rephrase the approved facts, never add contact points or figures that are not in them. */
export function composedTextProblem(text: string, field: PublicForm['fields'][number], input: PublicSubmissionInput): string | null {
    if (!['text', 'textarea', 'richtext', 'search'].includes(field.type)) return `${field.label}: only plain text questions can take a written answer; map an approved source instead.`;
    if (/\bwhat is\b|\d\s*[+*×÷]\s*\d|\d\s+[-x]\s+\d|captcha|human|robot|spam|security (?:question|check)|\bmath\b|anti.?bot/i.test(`${field.label} ${field.name}`)) return `${field.label}: this is a human check; a person answers it.`;
    if (/password|e-?mail|phone|url|website|link|price|budget|revenue|card|iban|ssn|tax/i.test(`${field.label} ${field.name}`)) return `${field.label}: map the approved source for this field; it cannot take a written answer.`;
    const max = Number(field.constraints?.maxlength);
    if (Number.isFinite(max) && max > 0 && text.length > max) return `${field.label}: the written answer is longer than the field's ${max}-character limit.`;
    const known = formSources(input).map(source => source.value).join(' \n ').toLowerCase();
    for (const found of text.match(URLISH) ?? []) if (!known.includes(found.toLowerCase().replace(/[).,]+$/, ''))) return `${field.label}: a written answer cannot add a link or email address that is not in the approved sources.`;
    for (const figure of text.match(/\d[\d,.]*\d|\d/g) ?? []) if (figure.length >= 2 && !known.includes(figure.toLowerCase())) return `${field.label}: a written answer cannot add figures (${figure}) that are not in the approved sources.`;
    return null;
}
export function formSources(input: PublicSubmissionInput) {
    return [{ label: 'Company name', value: input.companyName }, { label: 'Website', value: input.targetUrl }, { label: 'Description', value: input.description }, ...input.fields, ...(input.contactEmail?[{label:'Submission email (job setting)',value:input.contactEmail}]:[])];
}
export type GuidedSubmissionReply =
    | { state: 'waiting'; sessionId: string; revision: number; observation: FormObservation }
    | { state: 'running'; sessionId: string; revision: number }
    | { state: 'finished'; result: import('./publicForm').PublicSubmissionResult };
