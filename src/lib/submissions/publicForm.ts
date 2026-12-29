import { z } from 'zod';
import { isFieldInstruction } from './fieldValues';

export const publicSubmissionSchema = z.object({
    url: z.string().url().max(2000),
    targetUrl: z.string().url().max(2000),
    companyName: z.string().min(1).max(200),
    contactEmail: z.string().email().max(320).optional(),
    accountAccess: z.boolean().optional(),
    nativeMenu: z.boolean().optional(),
    /** Stop once before the final send so a person can check the filled form (job setting). */
    reviewBeforeSubmit: z.boolean().optional(),
    description: z.string().min(1).max(10000),
    fields: z.array(z.object({ label: z.string().min(1).max(200), value: z.string().max(10000) })).max(40),
});
export type PublicSubmissionInput = z.infer<typeof publicSubmissionSchema>;
export interface PublicFormField {
    label: string; name: string; type: string; selector: string; required: boolean;
    options: { value: string; label: string; selector?: string; transport?:{method:string;params:unknown[]} }[];
    menu?: { total:number; matches:number; offset:number; search:string; next?:number };
    selected?: boolean;
    checked?: boolean;
    /** The control already holds text (for example typed by a person during handoff). The value itself is never read. */
    filled?: boolean;
    /** For a radio button: the question its group answers. */
    question?: string;
    accept?: string;
    selectedLabels?: string[];
    picker?: { open: boolean; loading: boolean; searchable: boolean; emptyText?: string };
    constraints?: Partial<Record<'minlength' | 'maxlength' | 'min' | 'max' | 'step' | 'pattern', string>>;
}
export interface PublicForm {
    transport?: { kind:'livewire'; componentId:string; method:string };
    freePlanSelected?: boolean;
    selector: string; action: string; method: string; button: string;
    text: string; fields: PublicFormField[]; blocked: string[];
    /** Rendered instructions without off-screen picker announcements. Raw text remains authoritative for policy checks. */
    instructionText?: string;
    step?: 'continue' | 'submit';
    buttons?: { label: string; selector: string; action: string; method: string; step: 'continue' | 'submit'; transportMethod?:string }[];
}
export interface HandoffFieldReport {
    filled: string[];
    preserved: string[];
    remaining: { label: string; reason: string }[];
    detail?: string;
}
export interface PublicSubmissionResult {
    actions?: { kind: 'account' | 'continue' | 'submit' | 'unidentified'; by: 'person' | 'worker'; path: string; button?: string }[];
    fieldReport?: HandoffFieldReport;
    handoffCount?: number;
    /** Opaque worker capability; only authorized submission endpoints may use it. */
    handoff?: { sessionId: string; revision: number; expiresAt: string; inputDigest?: string; repositoryScreenshot?: string | null; extraScreenshots?: string[]; listingLogo?: string | null };
    progress?: 'details_entered' | 'account_created' | 'awaiting_moderation' | 'receipt_confirmed';
    status: 'submitted' | 'manual' | 'uncertain';
    message: string;
    url: string;
    actionUrl?: string;
    confirmation?: string;
    fields?: { label: string; value: string }[];
    steps?: { number: number; kind: 'continue' | 'submit'; url: string; fields: string[]; outcome?: 'advanced' | 'not_advanced' | 'confirmed' | 'unconfirmed' }[];
    stop?: { step: number; url: string; title: string; reasons: string[]; nextAction: string; headings: string[]; alerts: string[]; buttons: string[]; browserSession?: 'closed' | 'paused'; pendingStep?: boolean };
    modelPath?: import('@/lib/jobs/modelPath').ModelStep[];
    costMicros?: number;
    submissionContact?: import('./contact').SubmissionContact;
    /** Read-only main-document retries; URLs omit query strings. Never a replay of a submitted form. */
    navigationRetries?: { url: string; status: number }[];
    learning?: { reused: number; learned: number; unavailable: boolean };
    operator?: import('../operator/controller').OperatorEvent[];
    account?: import('./accountFlow').DirectoryAccountReceipt;
}

const norm = (text: string) => text.toLowerCase().replace(/[^a-z0-9]/g, '');
export function imagePurpose(label:string) {
    const words = label.replace(/([a-z])([A-Z])/g,'$1 $2').replace(/[_-]/g,' ').toLowerCase();
    if (/\bscreen\s*shots?\b/.test(words)) return 'screenshot';
    if (/\b(?:cover|banner|header image)\b/.test(words)) return 'cover';
    if (/\b(?:logo|brand mark|product icon|app icon)\b/.test(words)) return 'logo';
    return '';
}
/** Identify the step, not its filled values, picker results, DOM indexes or transient messages. */
export function publicFormStepKey(form: PublicForm): string {
    return JSON.stringify({ action: form.action, method: form.method,
        fields: form.fields.map(field => [field.name, field.label, field.type, field.required, field.constraints]),
        buttons: form.buttons?.map(button => [button.label, button.action, button.method]),
    });
}
/** New same-site controls may be another wizard step. The planner still has to establish relevance. */
export function continuationFormIndexes(before: PublicForm[], after: PublicForm[], entryUrl: string): number[] {
    const previous = new Set(before.map(publicFormStepKey));
    return after.flatMap((form, index) => {
        if (previous.has(publicFormStepKey(form)) || form.blocked.length || !form.buttons?.length) return [];
        try { if (new URL(form.action).origin !== new URL(entryUrl).origin) return []; } catch { return []; }
        if (form.fields.some(field => field.type === 'password')) return [];
        return [index];
    });
}
/** Only running usage counters are transient. Keep their upper limits and every other instruction. */
function stableFormText(text: string): string {
    return text
        .replace(/\b(characters?|chars?|words?)\s*:\s*\d+\s*\/\s*(\d+)\b/gi, '$1: [count] / $2')
        .replace(/\b\d+\s*\/\s*(\d+)\s+(characters?|chars?|words?)\b/gi, '[count] / $1 $2')
        .replace(/\b\d+\s+(characters?|chars?|words?)\s+(remaining|left)\b/gi, '[count] $1 $2');
}

/** Recheck meaning after filling, without mistaking a live counter or closed menu for changed terms. */
export function publicFormChanges(before: PublicForm | undefined, after: PublicForm | undefined): string[] {
    if (!before || !after) return ['The submission form disappeared or was replaced during filling.'];
    const changes: string[] = [];
    if (before.action !== after.action || before.method !== after.method) changes.push('The form destination or request method changed during filling.');
    if (JSON.stringify(before.buttons) !== JSON.stringify(after.buttons) || before.button !== after.button) changes.push('The available submission buttons or their prices changed during filling.');
    if (JSON.stringify(before.blocked) !== JSON.stringify(after.blocked)) changes.push(...(after.blocked.length ? after.blocked : ['The form restrictions changed during filling.']));
    // Unselected autocomplete results and menu visibility may change on blur. Selected chips may not.
    const stableField = (field: PublicFormField) => ({ ...field, filled: undefined, picker: undefined, options: field.type === 'combobox' ? undefined : field.options });
    for (let i = 0; i < Math.max(before.fields.length, after.fields.length); i++) {
        const previous = before.fields[i], current = after.fields[i];
        if (!previous || !current) changes.push(`${(current ?? previous).label}: a field was added or removed during filling.`);
        else if (JSON.stringify(stableField(previous)) !== JSON.stringify(stableField(current))) changes.push(`${current.label}: the field, required state, validation limits or selected choices changed during filling.`);
    }
    const previousText = stableFormText(before.instructionText ?? before.text), currentText = stableFormText(after.instructionText ?? after.text);
    if (previousText !== currentText) {
        let at = 0;
        while (at < Math.min(previousText.length, currentText.length) && previousText[at] === currentText[at]) at++;
        const excerpt = (text: string) => text.slice(Math.max(0, at - 35), at + 100);
        changes.push(`The form instructions changed during filling. Before: “${excerpt(previousText)}”. Now: “${excerpt(currentText)}”.`);
    }
    return changes.slice(0, 6);
}

/** Applies both when choosing a control and when mapping a value directly
 * into an advance action. Reject prices even on otherwise free listings. */
export function unsafeMenuOption(label:string) {
    return /(?:[$€£]\s*[1-9]|\b[1-9]\d*(?:\.\d+)?\s*(?:usd|eur|gbp)\b|\b(?:paid|upgrade|sponsored listing|featured listing|premium listing|express review|recurring charge)\b)/i.test(label);
}

/** Radio answers are the bot's to pick, except paid upgrades and consent, which stay with a person. */
export function radioChoiceProblem(field: { label: string; question?: string }): string | null {
    const question = field.question ?? '';
    if (/\b(?:agree|consent|accept|terms|privacy|subscribe|newsletter|signature)\b/i.test(`${field.label} ${question}`)) return `${field.label}: consent and subscription choices stay with a person.`;
    if (/\b(?:upgrade|premium|fast[- ]?track|expedited?|sponsor(?:ed|ship)?|featured|paid)\b/i.test(field.label)
        || /[$€£]\s*[1-9]/.test(field.label) && /\b(?:plan|listing|package|tier|option|review|submission type|pricing)\b/i.test(question)) return `${field.label}: this looks like a paid option. Choose the free option instead.`;
    return null;
}
export function preparePublicForm(form: PublicForm, input: PublicSubmissionInput, context: { websiteVerified?: boolean; freeConfirmed?: boolean; mappedValues?: Record<string, string>; keepHumanValues?: boolean } = {}) {
    const problems = [...form.blocked];
    const continuing = form.step === 'continue';
    if (!(continuing ? ['get', 'post'] : ['post']).includes(form.method) || new URL(form.action).origin !== new URL(input.url).origin) problems.push('This form does not submit directly to this site.');
    if (/\b(?:checkout|payment|billing|subscribe|purchase|order)\b/i.test(new URL(form.action).pathname)) problems.push('The form points to a purchase or subscription action.');
    const selectedButton = form.buttons?.find(button => button.selector === form.button);
    const freeButton = !!selectedButton && /^(?:free|submit (?:for )?free|free (?:listing|submission))(?:\s*[→>»])?$/i.test(selectedButton.label.trim());
    const freeConfirmed = freeButton || form.freePlanSelected || /\b(?:free\s+(?:listing|submission|directory|plan)|submit.{0,30}\bfree|no\s+(?:charge|fee))\b/i.test(form.text);
    if (!continuing && !freeConfirmed && !context.freeConfirmed) problems.push('A free submission was not explicitly confirmed in these steps.');
    // Dollar amounts in ordinary questions (such as a marketing budget) are answers, not prices for this listing.
    const priceText = form.fields.filter(field => field.type === 'radio' && !radioChoiceProblem(field)).reduce((text, field) => text.split(field.label).join(' '), form.text);
    if (/\b(?:checkout|credit card|card number|payment required|subscribe to a paid)\b/i.test(form.text) || !freeButton && !form.freePlanSelected && /[$€£]\s*[1-9]/.test(priceText)) problems.push('This form includes a payment step; complete it manually.');
    if (!form.button) problems.push(form.buttons?.length ? `Choose between these submission buttons: ${form.buttons.map(button => button.label).join(', ')}.` : 'No usable submission button was found.');
    const values: { selector: string; label: string; name: string; type: string; value: string }[] = [];
    let linksToCompany = false;
    let screenshotIndex = 0;
    for (const field of form.fields) {
        if(field.type==='file'){
            const purpose=imagePurpose(field.label+' '+field.name);
            const index = purpose === 'screenshot' ? screenshotIndex++ : 0;
            if(field.filled)continue;
            const matches=input.fields.filter(candidate=>{
                if(!/^https:\/\/\S+$/i.test(candidate.value))return false;
                return purpose ? imagePurpose(candidate.label)===purpose : norm(candidate.label)===norm(field.label)||norm(candidate.label)===norm(field.name);
            });
            const valuesForSlot=[...new Set(matches.map(candidate=>candidate.value))];
            const mapped=context.mappedValues?.[field.selector];
            const value=purpose === 'screenshot' ? valuesForSlot[index] : mapped && valuesForSlot.includes(mapped) ? mapped : valuesForSlot.length===1 ? valuesForSlot[0] : undefined;
            if(value && !form.transport){values.push({selector:field.selector,label:field.label,name:field.name,type:field.type,value});continue;}
            if(field.required)problems.push(`${field.label||field.name}: requires a person (${form.transport?'reactive upload':'no prepared public image URL'}).`);
            continue;
        }
        if (field.type === 'combobox') { if (field.required && !field.selected) problems.push(`${field.label || field.name}: choose a verified option in the dynamic picker.`); continue; }
        // Optional opt-ins are left untouched. Required consent still needs a person.
        if (field.type === 'checkbox' && (!field.required || field.checked)) continue;
        if (field.type === 'radio') {
            // A radio group is answered once any of its buttons is checked; optional groups are left alone.
            const group = field.name ? form.fields.filter(other => other.type === 'radio' && other.name === field.name) : [field];
            if (!group.some(other => other.checked) && group.some(other => other.required)) problems.push(`${field.question || field.label || field.name}: choose an answer.`);
            continue;
        }
        if (['password', 'checkbox', 'radio'].includes(field.type)) {
            problems.push(`${field.label || field.name}: requires a person (${field.type}).`);
            continue;
        }
        if (!['text', 'url', 'email', 'tel', 'textarea', 'richtext', 'select', 'number', 'date', 'datetime-local', 'time', 'month', 'week'].includes(field.type)) {
            if (field.required) problems.push(`${field.label || field.name}: unsupported control.`);
            continue;
        }
        // After a person took over, what they typed stands (for example a "What is 2+3?" check). Never overwrite it.
        if (context.keepHumanValues && field.filled) {
            if (['website', 'websiteurl', 'siteurl', 'companywebsite', 'businesswebsite', 'url', 'websitelink'].includes(norm(field.label)) || ['website', 'websiteurl', 'siteurl', 'url'].includes(norm(field.name))) linksToCompany = true;
            continue;
        }
        // A person may have cleared a suggested value to satisfy site validation.
        if (context.keepHumanValues && !field.required && /\boptional\b/i.test(field.label)) continue;
        const matching = input.fields.filter(candidate => norm(candidate.label) === norm(field.label) || norm(candidate.label) === norm(field.name));
        const distinct = [...new Set(matching.map(candidate => candidate.value.trim()).filter(value => value && !isFieldInstruction(value)))];
        const emailLabel = `${field.label} ${field.name}`.replace(/([a-z])([A-Z])/g, '$1 $2').replaceAll('_', ' ');
        const savedEmail = input.contactEmail && (field.type === 'email' || /\be[\s-]?mail\b/i.test(emailLabel)) ? input.contactEmail : undefined;
        if (!savedEmail && distinct.length > 1) { if (field.required) problems.push(`${field.label}: more than one prepared value.`); continue; }
        let value = savedEmail ?? context.mappedValues?.[field.selector] ?? distinct[0];
        const names = [norm(field.label), norm(field.name)];
        const website = names.some(name => ['website', 'websiteurl', 'siteurl', 'companywebsite', 'businesswebsite', 'url', 'websitelink'].includes(name));
        if (website) value = input.targetUrl;
        else if (!value && names.some(name => ['companyname', 'businessname', 'websitename', 'sitename', 'listingname', 'communityname'].includes(name))) value = input.companyName;
        else if (!value && norm(field.label) === 'name' && norm(field.name) === 'jobtitle' && /\b(?:submit|add) (?:a )?(?:listing|community)\b/i.test(form.text)) value = input.companyName;
        else if (!value && names.some(name => ['description', 'jobdescription', 'communitydescription', 'listingdescription', 'businessdescription', 'companydescription', 'websitedescription'].includes(name))) value = input.description;
        if (!value || isFieldInstruction(value)) { if (field.required) problems.push(`${field.label || field.name}: no verified value is available.`); continue; }
        if (field.type === 'url' && !website) {
            let valid = false;
            try {
                const url = new URL(value);
                valid = /^https?:$/.test(url.protocol) && !url.username && !url.password && !/\s/.test(value);
            } catch { /* The source may be prose instead of an address. */ }
            if (!valid) {
                if (field.required) problems.push(`${field.label || field.name}: a valid public web address is required.`);
                continue;
            }
        }
        if (field.type === 'select') {
            const options = field.options.filter(option => option.value === value || norm(option.label) === norm(value));
            if (options.length !== 1) { if (field.required) problems.push(`${field.label}: no unique matching option.`); continue; }
            if(!options[0].value || unsafeMenuOption(options[0].label) || field.options.filter(o=>o.value===options[0].value).length!==1){
                problems.push(`${field.label}: choose a unique, free option.`); continue;
            }
            value = options[0].value;
        }
        if (website || field.type === 'url' && value === input.targetUrl) linksToCompany = true;
        values.push({ selector: field.selector, label: field.label, name: field.name, type: field.type, value });
    }
    if (!linksToCompany && !context.websiteVerified) problems.push('The form has no verified company website field.');
    return { values, problems: [...new Set(problems)], websiteVerified: linksToCompany || Boolean(context.websiteVerified), freeConfirmed: freeConfirmed || Boolean(context.freeConfirmed) };
}

export function submissionConfirmation(before: string, after: string): string | null {
    // Curlie: "Suggestion Received / Your site suggestion has been received."
    const pattern = /(?:your\s+)?(?:(?:site|website|link|url)\s+)?(?:listing|submission|website|site|resource|entry|suggestion|application|request)\s+(?:(?:has been|was|is)\s+)?(?:successfully\s+)?(?:submitted|received|added|saved|pending\s+(?:approval|review))|thank you for (?:your )?(?:submission|submitting|suggestion|suggesting)/gi;
    const existing = new Set((before.match(pattern) ?? []).map(norm));
    for (const match of after.matchAll(pattern)) {
        if (existing.has(norm(match[0]))) continue;
        const surrounding = after.slice(Math.max(0, match.index! - 45), match.index! + match[0].length + 100).split(/[.!?\n]/).find(part => part.includes(match[0])) ?? '';
        // Saving a draft is not a receipt; unfinished verification/account steps must remain visible.
        if (/\bdraft\b|\b(?:not yet|not been|not|never|until|once|if|when)\b|\bstill (?:need|require)|\b(?:complete|finish) .{0,35}\b(?:first|before)\b/i.test(surrounding)) continue;
        const tail = after.slice(match.index! + match[0].length, match.index! + match[0].length + 130);
        if (/^(?:\s+for (?:review|approval|moderation)\b|(?:\s+successfully)?[.!]\s+your listing will be visible once approved\b)/i.test(tail)) {
            return match[0] + ' (pending approval)';
        }
        return match[0];
    }
    return null;
}
