import { z } from 'zod';

export const publicSubmissionSchema = z.object({
    url: z.string().url().max(2000),
    targetUrl: z.string().url().max(2000),
    companyName: z.string().min(1).max(200),
    contactEmail: z.string().email().max(320).optional(),
    description: z.string().min(1).max(10000),
    fields: z.array(z.object({ label: z.string().min(1).max(200), value: z.string().max(10000) })).max(40),
});
export type PublicSubmissionInput = z.infer<typeof publicSubmissionSchema>;
export interface PublicFormField {
    label: string; name: string; type: string; selector: string; required: boolean;
    options: { value: string; label: string; selector?: string }[];
    selected?: boolean;
    selectedLabels?: string[];
    picker?: { open: boolean; loading: boolean; searchable: boolean; emptyText?: string };
}
export interface PublicForm {
    selector: string; action: string; method: string; button: string;
    text: string; fields: PublicFormField[]; blocked: string[];
    step?: 'continue' | 'submit';
    buttons?: { label: string; selector: string; action: string; method: string; step: 'continue' | 'submit' }[];
}
export interface PublicSubmissionResult {
    status: 'submitted' | 'manual' | 'uncertain';
    message: string;
    url: string;
    actionUrl?: string;
    confirmation?: string;
    fields?: { label: string; value: string }[];
    steps?: { number: number; kind: 'continue' | 'submit'; url: string; fields: string[]; outcome?: 'advanced' | 'not_advanced' | 'confirmed' | 'unconfirmed' }[];
    stop?: { step: number; url: string; title: string; reasons: string[]; nextAction: string; headings: string[]; alerts: string[]; buttons: string[]; browserSession?: 'closed' };
    modelPath?: import('@/lib/jobs/modelPath').ModelStep[];
    costMicros?: number;
    submissionContact?: import('./contact').SubmissionContact;
    /** Read-only main-document retries; URLs omit query strings. Never a replay of a submitted form. */
    navigationRetries?: { url: string; status: number }[];
    learning?: { reused: number; learned: number; unavailable: boolean };
}

const norm = (text: string) => text.toLowerCase().replace(/[^a-z0-9]/g, '');
export function preparePublicForm(form: PublicForm, input: PublicSubmissionInput, context: { websiteVerified?: boolean; freeConfirmed?: boolean; mappedValues?: Record<string, string> } = {}) {
    const problems = [...form.blocked];
    const continuing = form.step === 'continue';
    if (!(continuing ? ['get', 'post'] : ['post']).includes(form.method) || new URL(form.action).origin !== new URL(input.url).origin) problems.push('This form does not submit directly to this site.');
    if (/\b(?:checkout|payment|billing|subscribe|purchase|order)\b/i.test(new URL(form.action).pathname)) problems.push('The form points to a purchase or subscription action.');
    const selectedButton = form.buttons?.find(button => button.selector === form.button);
    const freeButton = !!selectedButton && /^(?:free|submit (?:for )?free|free (?:listing|submission))(?:\s*[→>»])?$/i.test(selectedButton.label.trim());
    const freeConfirmed = freeButton || /\b(?:free\s+(?:listing|submission|directory|plan)|submit.{0,30}\bfree|no\s+(?:charge|fee))\b/i.test(form.text);
    if (!continuing && !freeConfirmed && !context.freeConfirmed) problems.push('A free submission was not explicitly confirmed in these steps.');
    if (/\b(?:checkout|credit card|card number|payment required|subscribe to a paid)\b/i.test(form.text) || !freeButton && /[$€£]\s*[1-9]/.test(form.text)) problems.push('This form includes a payment step; complete it manually.');
    if (!form.button) problems.push(form.buttons?.length ? `Choose between these submission buttons: ${form.buttons.map(button => button.label).join(', ')}.` : 'No usable submission button was found.');
    const values: { selector: string; label: string; name: string; type: string; value: string }[] = [];
    let linksToCompany = false;
    for (const field of form.fields) {
        if (field.type === 'combobox') { if (field.required && !field.selected) problems.push(`${field.label || field.name}: choose a verified option in the dynamic picker.`); continue; }
        // Optional opt-ins are left untouched. Required consent still needs a person.
        if (field.type === 'checkbox' && !field.required) continue;
        if (['password', 'file', 'checkbox', 'radio'].includes(field.type)) {
            problems.push(`${field.label || field.name}: requires a person (${field.type}).`);
            continue;
        }
        if (!['text', 'url', 'email', 'tel', 'textarea', 'select', 'number'].includes(field.type)) {
            if (field.required) problems.push(`${field.label || field.name}: unsupported control.`);
            continue;
        }
        const matching = input.fields.filter(candidate => norm(candidate.label) === norm(field.label) || norm(candidate.label) === norm(field.name));
        const distinct = [...new Set(matching.map(candidate => candidate.value.trim()).filter(Boolean))];
        const emailLabel = `${field.label} ${field.name}`.replace(/([a-z])([A-Z])/g, '$1 $2').replaceAll('_', ' ');
        const savedEmail = input.contactEmail && (field.type === 'email' || /\be[\s-]?mail\b/i.test(emailLabel)) ? input.contactEmail : undefined;
        if (!savedEmail && distinct.length > 1) { problems.push(`${field.label}: more than one prepared value.`); continue; }
        let value = savedEmail ?? context.mappedValues?.[field.selector] ?? distinct[0];
        const names = [norm(field.label), norm(field.name)];
        const website = names.some(name => ['website', 'websiteurl', 'siteurl', 'companywebsite', 'businesswebsite', 'url', 'websitelink'].includes(name));
        if (website) value = input.targetUrl;
        else if (!value && names.some(name => ['companyname', 'businessname', 'websitename', 'sitename', 'listingname'].includes(name))) value = input.companyName;
        else if (!value && names.some(name => ['description', 'listingdescription', 'businessdescription', 'companydescription', 'websitedescription'].includes(name))) value = input.description;
        if (!value) { if (field.required) problems.push(`${field.label || field.name}: no verified value is available.`); continue; }
        if (field.type === 'select') {
            const options = field.options.filter(option => option.value === value || norm(option.label) === norm(value));
            if (options.length !== 1) { problems.push(`${field.label}: no unique matching option.`); continue; }
            value = options[0].value;
        }
        if (website || field.type === 'url' && value === input.targetUrl) linksToCompany = true;
        values.push({ selector: field.selector, label: field.label, name: field.name, type: field.type, value });
    }
    if (!linksToCompany && !context.websiteVerified) problems.push('The form has no verified company website field.');
    return { values, problems: [...new Set(problems)], websiteVerified: linksToCompany || Boolean(context.websiteVerified), freeConfirmed: freeConfirmed || Boolean(context.freeConfirmed) };
}

export function submissionConfirmation(before: string, after: string): string | null {
    const pattern = /(?:your\s+)?(?:listing|submission|website|resource|entry)\s+(?:(?:has been|was|is)\s+)?(?:successfully\s+)?(?:submitted|received|added|saved|pending\s+(?:approval|review))|thank you for (?:your )?(?:submission|submitting)/gi;
    const existing = new Set((before.match(pattern) ?? []).map(norm));
    return (after.match(pattern) ?? []).find(message => !existing.has(norm(message))) ?? null;
}
