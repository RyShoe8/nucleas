import { bindMenuDecision, menuObservation, type MenuQuery } from './nativeMenu';
import { lookup } from 'node:dns/promises';
import { openPage, type Options, type PageNavigation } from './adminForms';
import { isSafePublicHost, isSafePublicHttpsUrl } from '../../src/lib/ai/tools/ssrf';
import { continuationFormIndexes, preparePublicForm, publicFormChanges, publicFormStepKey, publicSubmissionSchema, submissionConfirmation, type PublicForm, type PublicSubmissionResult, type HandoffFieldReport } from '../../src/lib/submissions/publicForm';
import { publicFact, formDecisionSchema, formSources, radioChoiceProblem, searchTermProblem, validateFormDecision, type FormDecision, type FormObservation } from '../../src/lib/submissions/formAgent';

import { PUBLIC_FORMS_SCRIPT, PAGE_EVIDENCE_SCRIPT, ACCOUNT_EVIDENCE_SCRIPT, CLICKABLE_ELEMENTS_SCRIPT } from './publicFormInspection';
import { accountBlocker, accountFormMode, prepareAccountForm, safeAccountLink, type AccountSecret, type DirectoryAccountMode, type DirectoryAccountReceipt } from '../../src/lib/submissions/accountFlow';
import { FORM_TIMING } from '../../src/lib/submissions/timing';
import { confirmedReceiptEntry, matchingDraft, RECEIPT_INSPECTION_SCRIPT, safeReceiptLink, type ReceiptInspection } from '../../src/lib/submissions/receiptInspection';
import {matchesReactiveAction, matchesReactiveLookup} from '../../src/lib/submissions/reactiveForm';
import {submissionAsset} from './submissionAsset';
import { fillGallery } from './listingGallery';
import {ScreenshotUpload} from './listingUpload';
import { humanNotice } from './humanNotices';
export { PUBLIC_FORMS_SCRIPT } from './publicFormInspection';

export type FormPage = Parameters<Parameters<typeof openPage>[3]>[0];
class HumanHandoff extends Error { constructor(readonly receipt: PublicSubmissionResult) { super(receipt.message); } }
type StepSnapshot = Pick<FormObservation, 'url' | 'title' | 'headings' | 'alerts' | 'blockers' | 'forms'> & { text: string; busy: boolean };
function listingControl(page: FormPage, field: {selector: string; type: string}) {
    if (field.type === 'richtext' && field.selector.includes(' iframe[')) {
        return page.frameLocator(field.selector).locator('body[contenteditable="true"]');
    }
    return page.locator(field.selector);
}

/** Fill known plain fields before handing over. Never click, submit, overwrite human input,
 * accept consent, fill passwords, or interact with the challenge itself. */
export async function prefillHumanFields(page: FormPage, forms: PublicForm[], input: import('../../src/lib/submissions/publicForm').PublicSubmissionInput, keepHumanValues = false, onlySelector?:string) {
    const eligible=forms.filter(form=>new URL(form.action).origin===new URL(input.url).origin
        && form.blocked.every(reason=>/captcha|bot challenge/i.test(reason)||accountBlocker(reason))
        && !/\b(?:checkout|payment required|card number)\b/i.test(form.text));
    const report: HandoffFieldReport = {filled: [], preserved: [], remaining: []};
    const listingForms = eligible.filter(form => form.fields.some(f => f.type === 'url' || /website|company.?name|listing.?description/i.test(f.name)));
    const form = eligible.length === 1 ? eligible[0] : listingForms.length === 1 ? listingForms[0] : undefined;
    if (!form) {
        report.detail = eligible.length ? 'Several forms match. Choose the listing form.' : 'No editable listing form was identified on this page.';
        return report;
    }
    const prepared = preparePublicForm(form, input, { keepHumanValues });
    for (const field of form.fields) {
        if(onlySelector && field.selector!==onlySelector)continue;
        const label = field.question || field.label || field.name || 'Unnamed field';
        if (field.filled || field.checked || field.selected) { report.preserved.push(label); continue; }
        const value = prepared.values.find(v => v.selector === field.selector)?.value;
        const supported = ['text','email','url','tel','textarea','richtext','number','select','date','time','month','week','datetime-local'].includes(field.type);
        if (!supported || !value || /required.*not provided|^choose (?:closest|an? )|^upload /i.test(value)) {
            if (field.required && !report.remaining.some(f => f.label === label)) report.remaining.push({label, reason: supported ? 'No confirmed value or unique option' : 'Needs your input'});
            continue;
        }
        try {
            const control = listingControl(page, field);
            if (await control.count() !== 1) throw Error();
            const read = () => field.type === 'richtext'
                ? page.evaluate<string>('(() => { const el=document.querySelector(' + JSON.stringify(field.selector) + '); return (el.contentDocument?.body ?? el).innerText.trim(); })()')
                : control.inputValue({timeout: 1500});
            if (await read()) { report.preserved.push(label); continue; }
            if (field.type === 'select') await control.selectOption({value}, {timeout: 2500});
            else await control.fill(value, {timeout: 2500});
            if (await read() !== value) throw Error();
            report.filled.push(label);
        } catch {
            if (field.required) report.remaining.push({label, reason: 'Entry could not be verified'});
        }
    }
    return report;
}
/** Only separate writes to an observed, unambiguous authentication form. */
export function humanAccountActions(forms: PublicForm[]): Set<string> {
    // Optional profile fields (bio, website, social links) are common on sign-up forms (unita.co's MyListing
    // theme); only required listing-like fields, or fields that name a listing itself, make it a combined form.
    const listingLike = (field: PublicForm['fields'][number]) => (field.type === 'url' && !/linkedin|twitter|social.?profile/i.test(field.name+' '+field.label)) || field.type === 'textarea' || field.type === 'richtext' || /company|business|website|listing|description/i.test(`${field.name} ${field.label}`);
    const accountOnly = (form: PublicForm) => form.method.toLowerCase() === 'post' && !!accountFormMode(form)
        && form.fields.some(field => field.type === 'password')
        && !form.fields.some(field => field.required && listingLike(field) || /listing|product|categor|tagline|pricing/i.test(`${field.name} ${field.label}`));
    return new Set(forms.filter(form => accountOnly(form) && forms.filter(other => other.action === form.action).every(accountOnly)).map(form => form.action));
}
const IN_FLOW_SCRIPT = PUBLIC_FORMS_SCRIPT.replace('const inFlow = false;', 'const inFlow = true;');
/** Some account forms send JSON to an API instead of their HTML action. Match the
 * observed credential fields exactly. Never retain or log the payload. */
function accountApiWrite(forms: PublicForm[], body?: string) {
    if (!body || body.length > 32_768) return false;
    let keys: string[];
    try {
        keys = body.trimStart().startsWith('{') ? Object.keys(JSON.parse(body)) : [...new URLSearchParams(body).keys()];
    } catch { return false; }
    const endpoints = humanAccountActions(forms);
    return forms.some(form => endpoints.has(form.action)
        && form.fields.some(field => field.type === 'password' && keys.includes(field.name))
        && form.fields.some(field => (field.type === 'email' || /^(?:username|login|email)$/i.test(field.name)) && keys.includes(field.name))
        && keys.every(key => form.fields.some(field => field.name === key)));
}
const GATEWAY_ERRORS = new Set([502, 503, 504]);
const addDiagnostic = (items: string[], value: string) => { if (items.length < 4 && !items.includes(value)) items.push(value); };
const controlShape = (form: PublicForm) => JSON.stringify({action:form.action,method:form.method,blocked:form.blocked,buttons:form.buttons,fields:form.fields.map(field=>[field.selector,field.label,field.name,field.type,field.required,field.constraints])});
/** Wait for actual option/selection state, not a fixed guess at an autocomplete's network latency. */
async function settlePicker(page: FormPage, script: string, formSelector: string, fieldSelector: string, deadline: number, selectedLabel?: string) {
    const until=Math.min(deadline-15_000,Date.now()+5000);
    let previous='', stableSince=0;
    while(Date.now()<until){
        const forms=await page.evaluate<PublicForm[]>(script);
        const field=forms.find(form=>form.selector===formSelector)?.fields.find(field=>field.selector===fieldSelector);
        if(!field)return undefined;
        if(selectedLabel && field.selectedLabels?.includes(selectedLabel))return field;
        const key=JSON.stringify([field.options.map(option=>[option.value,option.label]),field.picker]);
        if(key!==previous){previous=key;stableSince=Date.now();}
        if(!selectedLabel&&!field.picker?.loading&&(field.options.length||field.picker?.emptyText)&&Date.now()-stableSince>=500)return field;
        await page.waitForTimeout(250);
    }
    return (await page.evaluate<PublicForm[]>(script)).find(form=>form.selector===formSelector)?.fields.find(field=>field.selector===fieldSelector);
}
type ClickableElement = { index: number; label: string; role: string; state?: string; selector: string; transport?: { method: string; params: unknown[] }; componentId?: string };
/** Click by locator; when an overlay or a custom widget swallows that, click the element's own centre if it is on top there. */
export async function clickWithFallback(page: FormPage, selector: string, timeout = 5000): Promise<'locator' | 'coordinates'> {
    try { await page.locator(selector).click({ timeout }); return 'locator'; }
    catch (error) {
        const point = await page.evaluate<{ x: number; y: number } | null>(`(() => {
            const el = document.querySelector(${JSON.stringify(selector)});
            if (!el) return null;
            el.scrollIntoView({ block: 'center', inline: 'center' });
            const r = el.getBoundingClientRect();
            if (r.width < 2 || r.height < 2) return null;
            const x = r.left + r.width / 2, y = r.top + r.height / 2, top = document.elementFromPoint(x, y);
            return top && (top === el || el.contains(top) || top.contains(el)) ? { x, y } : null;
        })()`);
        if (!point) throw error;
        await page.mouse.click(point.x, point.y);
        return 'coordinates';
    }
}
const words = (text: string) => text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(word => word.length > 2);
/** Rank observed picker options against what was searched and the approved facts; the model still makes the choice. */
export function closestOption(options: { label: string }[], search: string, context = ''): number | undefined {
    const wanted = new Set(words(search)), background = new Set(words(context));
    let best: number | undefined, bestScore = 0;
    options.forEach((option, index) => {
        const label = option.label.toLowerCase(), tokens = words(option.label);
        let score = label === search.toLowerCase().trim() ? 100 : 0;
        for (const token of tokens) { if (wanted.has(token)) score += 10; else if ([...wanted].some(word => token.startsWith(word) || word.startsWith(token))) score += 6; if (background.has(token)) score += 1; }
        if (/^(?:add|create|suggest)\s+(?:a\s+)?new\b/i.test(option.label)) score = 0;
        if (score > bestScore) { best = index; bestScore = score; }
    });
    return best;
}
/** Suppress diagnostic noise only; this never permits a request or hides the selected form action. */
export function isBackgroundCollectionRequest(rawUrl: string, entryUrl: string, actionUrl?: string): boolean {
    const url = new URL(rawUrl), action = actionUrl ? new URL(actionUrl) : null;
    if (action && url.origin === action.origin && url.pathname === action.pathname) return false;
    return /^(?:\/g|\/j)?\/collect$/.test(url.pathname)
        && (/(^|\.)(google-analytics\.com|googletagmanager\.com|google\.com)$/.test(url.hostname) || url.origin === new URL(entryUrl).origin && url.pathname === '/g/collect');
}
/** A verified failed HTML lookup can replace the document without changing history (e.g. Turbo). */
function renderedGatewayError(snapshot: StepSnapshot, status: number): boolean {
    const heading = [snapshot.title, ...snapshot.headings].join(' ');
    return !snapshot.forms.length && GATEWAY_ERRORS.has(status) && new RegExp(`\\b${status}\\b`).test(heading)
        && /bad gateway|gateway time.?out|service unavailable|temporarily unavailable|error(?:\s+code)?|\bHTTP\b/i.test(heading);
}
/** Ignore filled values, picker announcements and transient DOM selectors when comparing steps. */
function stepKey(state: Pick<StepSnapshot, 'url' | 'forms'>): string {
    return JSON.stringify({ url: state.url, forms: state.forms.map(publicFormStepKey) });
}
async function stepSnapshot(page: FormPage, button: string): Promise<StepSnapshot> {
    return page.evaluate<StepSnapshot>(`(() => {
        const visible = el => !!el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden';
        const button = document.querySelector('[data-nucleas-activated]') || document.querySelector(${JSON.stringify(button)});
        const busy = document.readyState === 'loading' || !!(button && visible(button) && (button.disabled || button.getAttribute('aria-busy') === 'true'))
            || [...document.querySelectorAll('form[aria-busy="true"],[role="progressbar"]')].some(visible);
        return { url: location.href, text: (document.body?.innerText || '').slice(0, 100000), forms: ${IN_FLOW_SCRIPT}, ...${PAGE_EVIDENCE_SCRIPT}, busy };
    })()`);
}
// A quiet network can still leave the user looking at an empty app shell.
// Wait once for local scripts to mount the controls before spending a model
// turn or asking a person. This read never navigates or repeats a click.
async function settleListingPage(page: FormPage, script: string, deadline: number, origin: string, forms: PublicForm[]) {
    const until = Math.min(deadline - 15_000, Date.now() + 8000);
    let previous = '', stableSince = 0;
    while (Date.now() < until && new URL(page.url()).origin === origin) {
        const loading = await page.evaluate<boolean>(`(() => {
            const visible = el => el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden';
            const has = selectors => [...document.querySelectorAll(selectors)].some(visible);
            if (has('[role="alert"],input[type=password],.g-recaptcha,.h-captcha,.cf-turnstile,iframe[src*="captcha"]')) return false;
            if (has('main[aria-busy=true],form[aria-busy=true],[role=progressbar]')) return true;
            const text = (document.body?.innerText || '').trim();
            if (has('input,select,textarea,button,[role=button]')) return false;
            return !text || /(?:^|\\n)\\s*(?:loading|please wait|preparing (?:the )?form)\\b/i.test(text) ||
              (text.length < 120 && /^(?:submit|add|list) (?:your |a |new )?(?:site|website|listing|community|project|product)\\b/i.test(text));
        })()`);
        if (!loading) {
            const key = JSON.stringify(forms.map(controlShape));
            if (key !== previous) { previous = key; stableSince = Date.now(); }
            if (Date.now() - stableSince >= 400) break;
        } else previous = '';
        await page.waitForTimeout(200);
        if (new URL(page.url()).origin !== origin) break;
        forms = await page.evaluate<PublicForm[]>(script);
    }
    return forms;
}

/** Read the retained tab after a handback. Redirects can replace the document while it is being inspected. */
async function handbackSnapshot(page: FormPage): Promise<StepSnapshot> {
    let previous: StepSnapshot | undefined;
    for (let attempt = 0; attempt < 12; attempt++) {
        await page.waitForTimeout(250);
        try {
            const current = await stepSnapshot(page, 'button');
            if (current.url === page.url() && previous && stepKey(previous) === stepKey(current)
                && (current.text.trim() || current.forms.length)) return current;
            previous = current;
        } catch {
            previous = undefined;
        }
    }
    return stepSnapshot(page, 'button');
}

/** Turbo/SPA navigation can begin after the click and after networkidle. Never click twice to make it catch up. */
async function waitForStep(page: FormPage, before: StepSnapshot, button: string, deadline: number, sent: () => boolean, continuing: boolean, hasHttpFailure: (snapshot: StepSnapshot) => boolean) {
    const until = Math.min(deadline - 1000, Date.now() + 12000);
    const previousForms = new Set(before.forms.map(publicFormStepKey));
    let latest = before, stable = '', stableSince = 0;
    while (Date.now() < until) {
        try {
            latest = await stepSnapshot(page, button);
            const confirmation = sent() && !hasHttpFailure(latest) ? submissionConfirmation(before.text, latest.text) : null;
            if (confirmation) return { snapshot: latest, advanced: true, confirmation };
            const key = stepKey(latest);
            // A redirect adding ?url= to the same form is not a new wizard step.
            const changed = latest.forms.some(form => !previousForms.has(publicFormStepKey(form)))
                || latest.forms.length === 0 && latest.url !== before.url;
            const attention = hasHttpFailure(latest) || latest.blockers.length > 0 || latest.alerts.some(alert => !before.alerts.includes(alert));
            const settled = JSON.stringify([key, latest.alerts, latest.blockers]);
            if (!latest.busy && (changed && (continuing || latest.forms.length > 0) || attention)) {
                if (settled !== stable) { stable = settled; stableSince = Date.now(); }
                else if (Date.now() - stableSince >= 500) return { snapshot: latest, advanced: changed, confirmation: null };
            } else stable = '';
        } catch { /* A navigation briefly destroys the old document; keep observing within the same bound. */ }
        await page.waitForTimeout(250);
    }
    // One final read keeps the receipt's page and visible errors accurate even at the deadline.
    latest = await stepSnapshot(page, button).catch(() => latest);
    return { snapshot: latest, advanced: false, confirmation: sent() && !hasHttpFailure(latest) ? submissionConfirmation(before.text, latest.text) : null };
}

/** One isolated session, bounded verified steps and one POST per step. Account secrets arrive privately from the server. */
export async function submitPublicListing(raw: unknown, options: Pick<Options, 'allowInsecure' | 'executablePath'> & { decide?: (observation: FormObservation) => Promise<FormDecision>; takeAccountSecret?: () => AccountSecret | undefined; onPage?: (page: FormPage) => void; humanHandoff?: (page: FormPage, receipt: PublicSubmissionResult) => Promise<boolean> } = {}): Promise<PublicSubmissionResult> {
    const input = publicSubmissionSchema.parse(raw);
    const screenshotUpload = new ScreenshotUpload();
    const stagedImages = new Map<string,string>();
    if (!options.allowInsecure && (!isSafePublicHttpsUrl(input.url) || !isSafePublicHttpsUrl(input.targetUrl))) throw Error('A public HTTPS destination and company URL are required.');
    let armedAction = '';
    let armedForm:PublicForm|undefined;
    let reactiveLookup: {url:string;scope:Parameters<typeof matchesReactiveLookup>[0]} | undefined;
    let sent = false;
    let listingSent = false;
    let unidentifiedWrite = false;
    let lastReceiptCheckpoint = '';
    let previousBlocker = '';
    let repeatedBlockers = 0;
    let accountStep = false;
    let returnedToListing = false;
    let stepSent = false;
    let clicking = false;
    let operating = 'inspect the submission page';
    const steps: NonNullable<PublicSubmissionResult['steps']> = [];
    const actions: NonNullable<PublicSubmissionResult['actions']> = [];
    function recordWrite(kind: typeof actions[number]['kind'], by: 'person' | 'worker', url: string, button?: string) {
        if (actions.length < 40) actions.push({ kind, by, path: new URL(url).pathname, ...(button ? { button: button.slice(0,100) } : {}) });
    }
    const filled = new Map<string, string>();
    let deadline = Date.now() + (options.decide ? FORM_TIMING.sessionMs : 90_000);
    let canHandoff = false, humanControl = false, humanWrote = false;
    let humanAccountWrote = false;
    let humanPage: FormPage | undefined;
    let handoffAccountPage = '';
    let handoffAccountActions = new Set<string>();
    let checkingReceipt = false;
    const receiptPages = new Set<string>();
    let menuQuery: MenuQuery | undefined;
    const verifiedSelections = new Map<string, {value:string;label:string}>();
    let observation: FormObservation | undefined;
    let stop: PublicSubmissionResult['stop'];
    let continuation: { afterStep: number; button: string; candidates: string[] } | undefined;
    let approvedContinuation: string | undefined;
    let account: DirectoryAccountReceipt | undefined;
    let credentialPhase = false;
    let verificationAttempts = 0;
    const accountAttempts = new Set<DirectoryAccountMode>();
    const accountPages = new Set<string>();
    const secrets = new Map<string, string>();
    const redact = <T>(value: T): T => JSON.parse(JSON.stringify(value, (_key, item) => {
        if (typeof item !== 'string') return item;
        for (const [secret, replacement] of secrets) item = item.split(secret).join(replacement).split(encodeURIComponent(secret)).join(replacement);
        return item;
    })) as T;
    const blockedRequests: string[] = [];
    const requestErrors: string[] = [];
    const navigationRetries: NonNullable<PublicSubmissionResult['navigationRetries']> = [];
    let stepAction = '';
    const backgroundCollection = (rawUrl: string) => isBackgroundCollectionRequest(rawUrl, input.url, stepAction);
    const resolved = new Map<string, Promise<boolean>>();
    const publicUrl = async (rawUrl: string) => {
        if (options.allowInsecure) return new URL(rawUrl).origin === new URL(input.url).origin;
        // A person may meet a directory whose own forms still post over plain http (common on WordPress).
        // Allow that only for the directory's own host while they are in control; DNS is still checked below.
        const plainOwnHost = humanControl && rawUrl.startsWith('http://') && new URL(rawUrl).hostname === new URL(input.url).hostname && isSafePublicHttpsUrl(rawUrl.replace(/^http:/, 'https:'));
        if (!plainOwnHost && !isSafePublicHttpsUrl(rawUrl)) return false;
        const host = new URL(rawUrl).hostname;
        if (!resolved.has(host)) resolved.set(host, lookup(host, { all: true }).then(addresses => addresses.length > 0 && addresses.every(address => isSafePublicHost(address.address))).catch(() => false));
        return resolved.get(host)!;
    };
    let currentUrl = input.url;
    const result = (status: PublicSubmissionResult['status'], message: string): PublicSubmissionResult => redact({ status, message, url: currentUrl, steps, actions: [...actions], fields: [...filled].map(([label, value]) => ({ label, value })), ...(account ? { account } : {}), ...(stop ? { stop } : {}), ...(navigationRetries.length ? { navigationRetries } : {}) });
    const handoff = (message: string, reasons = [message]) => {
        const nextAction = 'Check the form in Nucleas. Mark it submitted only after the site confirms receipt.';
        stop = { step: observation?.step ?? steps.length + 1, url: currentUrl, title: observation?.title ?? '', reasons: reasons.slice(0,12), nextAction, browserSession: 'closed', ...(continuation || approvedContinuation ? { pendingStep: true } : {}), headings: observation?.headings ?? [], alerts: observation?.alerts ?? [], buttons: observation?.forms.flatMap(form => form.buttons?.map(button => button.label) ?? []).slice(0,12) ?? [] };
        const partial = actions.some(action => action.kind === 'continue');
        const receipt = result(listingSent || unidentifiedWrite || (partial && !options.humanHandoff) ? 'uncertain' : 'manual', `Stopped at step ${stop.step}. ${message}${listingSent ? ' A listing submission was attempted; check the destination before retrying.' : unidentifiedWrite ? ' An unidentified write may have sent the listing; check before retrying.' : partial ? ' Earlier steps sent data. No final listing submission was observed.' : account ? ' Account access is separate; no listing was sent.' : ''}`);
        if (canHandoff && options.humanHandoff) throw new HumanHandoff(receipt);
        return receipt;
    };
    try {
        if (!await publicUrl(input.url)) return result('manual', 'The destination could not be verified as a public site.');
        return await openPage({ url: input.url, baseUrl: new URL(input.url).origin, cookies: [] }, {
            ...options,
            requestPolicy: async (url, method, body) => {
                if (credentialPhase && new URL(url).origin !== new URL(input.url).origin) return false;
                if (!await publicUrl(url)) {
                    if (humanControl && !['GET','HEAD','OPTIONS'].includes(method)) humanNotice(humanPage, `Nucleas blocked your ${method} to ${new URL(url).host}${new URL(url).pathname} because it is not a public HTTPS address.`);
                    return false;
                }
                // Only the person holding this session can write during handoff. No model runs then.
                if (humanControl) {
                    if (!['GET','HEAD','OPTIONS'].includes(method) && new URL(url).origin === new URL(input.url).origin && !backgroundCollection(url)) {
                        // A person can navigate to registration after the handoff starts. Inspect
                        // the current form at send time; the initial page alone is stale evidence.
                        // Bounded: the page may be mid-navigation, and the person's request must not wait on it.
                        const endpoint = new URL(url).href;
                        const knownAccountAction = humanPage?.url() === handoffAccountPage && handoffAccountActions.has(endpoint);
                        const forms = method === 'POST' && humanPage && !knownAccountAction
                            ? await Promise.race([humanPage.evaluate<PublicForm[]>(IN_FLOW_SCRIPT).catch(() => []), new Promise<PublicForm[]>(resolve => setTimeout(() => resolve([]), 2000))]) : [];
                        if (method === 'POST' && (knownAccountAction || humanAccountActions(forms).has(endpoint) || accountApiWrite(forms, body))) {
                            humanAccountWrote = true;
                            recordWrite('account', 'person', url);
                        } else {
                            const buttons = forms.flatMap(form => form.buttons ?? []).filter(button => button.action === endpoint && button.method.toUpperCase() === method);
                            const kind = buttons.length === 1 ? buttons[0].step : 'unidentified';
                            humanWrote = true;
                            if (kind === 'submit') listingSent = true;
                            if (kind === 'unidentified') unidentifiedWrite = true;
                            recordWrite(kind, 'person', url, buttons.length === 1 ? buttons[0].label : undefined);
                        }
                    }
                    return true;
                }
                if (checkingReceipt && !['GET','HEAD','OPTIONS'].includes(method)) return false;
                if (checkingReceipt && new URL(url).origin === new URL(input.url).origin && !safeReceiptLink(url, new URL(input.url).origin)) return false;
                if (['GET', 'HEAD', 'OPTIONS'].includes(method)) return true;
                if (method === 'POST' && screenshotUpload.allow(url, body)) return true;
                if (method === 'POST' && reactiveLookup && new URL(url).href === reactiveLookup.url && matchesReactiveLookup(reactiveLookup.scope, body)) return true;
                if (method !== 'POST' || !armedAction || new URL(url).href !== armedAction || stepSent) { if (clicking && !backgroundCollection(url)) addDiagnostic(blockedRequests, `${method} ${new URL(url).pathname}`); return false; }
                if(armedForm && !matchesReactiveAction(armedForm,body))return false;
                sent = stepSent = true;
                if (!accountStep && armedForm?.step !== 'continue') listingSent = true;
                recordWrite(accountStep ? 'account' : armedForm?.step ?? 'submit', 'worker', url, armedForm?.buttons?.find(button => button.selector === armedForm?.button)?.label);
                return true;
            },
        }, false, async (page, _origin, initialNavigation) => {
          options.onPage?.(page);
          let mainNavigation: PageNavigation | null = initialNavigation;
          let lookupNavigation: (PageNavigation & { html: boolean }) | null = null;
          const relevantRequest = (url: string, navigation: boolean) => {
            if (!clicking) return false;
            try { const actual = new URL(url), expected = new URL(stepAction); return actual.origin === expected.origin && (navigation || actual.pathname === expected.pathname); } catch { return false; }
          };
          page.on('response', response => {
            const request = response.request();
            if (request.method() === 'POST') screenshotUpload.response(response.url(),response.status());
            let inMainFrame = false;
            try { inMainFrame = request.frame() === page.mainFrame(); } catch { /* Service-worker requests have no page frame. */ }
            const main = request.isNavigationRequest() && inMainFrame;
            if (main) { mainNavigation = { url: response.url(), status: response.status(), method: request.method() }; lookupNavigation = null; }
            if (request.isNavigationRequest() && !main) return;
            // Turbo-style forms fetch the next GET page before replacing the document and URL.
            if (!main && inMainFrame && request.method() === 'GET' && relevantRequest(response.url(), false)) lookupNavigation = { url: response.url(), status: response.status(), method: request.method(), html: /^(?:text\/html|application\/xhtml\+xml)(?:\s*;|$)/i.test(response.headers()['content-type'] ?? '') };
            if (humanControl && response.status() >= 400 && request.method() !== 'GET' && !backgroundCollection(response.url())) humanNotice(page, `The site answered your ${request.method()} to ${new URL(response.url()).pathname} with HTTP ${response.status()}.${response.status() === 403 || response.status() === 429 ? ' It may be refusing this server; finish this one from Open directory in your own browser.' : ''}`);
            if (response.status() >= 400 && relevantRequest(response.url(), main)) addDiagnostic(requestErrors, `The destination returned HTTP ${response.status()} for ${new URL(response.url()).pathname}.`);
          });
          page.on('requestfailed', request => {
            if (humanControl && request.method() !== 'GET' && !backgroundCollection(request.url())) humanNotice(page, `Your ${request.method()} to ${new URL(request.url()).pathname} did not go through (${request.failure()?.errorText?.slice(0, 80) ?? 'network error'}).`);
            const main = request.isNavigationRequest() && request.frame() === page.mainFrame();
            if (request.isNavigationRequest() && !main) return;
            if (relevantRequest(request.url(), main) && !backgroundCollection(request.url())) addDiagnostic(requestErrors, `The request to ${new URL(request.url()).pathname} failed: ${request.failure()?.errorText?.slice(0, 160) ?? 'network error'}.`);
          });
          const pageFailure = (snapshot?: StepSnapshot) => {
              const direct = [lookupNavigation, mainNavigation].find(navigation => navigation && navigation.url === page.url() && navigation.status >= 400);
              if (direct) return direct;
              return snapshot && lookupNavigation?.html && renderedGatewayError(snapshot, lookupNavigation.status) ? lookupNavigation : null;
          };
          const recoverGateway = async (allowed: boolean, snapshot?: StepSnapshot) => {
            let retries = 0;
            while (allowed && !sent && retries < 2 && Date.now() < deadline - 20_000) {
                const failure = pageFailure(snapshot);
                if (!failure || failure.method !== 'GET' || !GATEWAY_ERRORS.has(failure.status) || new URL(failure.url).origin !== new URL(input.url).origin) break;
                const evidence = await page.evaluate<Pick<FormObservation,'blockers'>>(PAGE_EVIDENCE_SCRIPT);
                if (evidence.blockers.length) break;
                await page.waitForTimeout(1000 * ++retries);
                // Re-open only the observed GET URL. Never click the form again or re-arm its POST endpoint.
                armedAction = '';
                const url = new URL(failure.url);
                navigationRetries.push({ url: url.origin + url.pathname, status: failure.status });
                requestErrors.length = 0; blockedRequests.length = 0;
                operating = 'retry the temporary page-loading failure';
                lookupNavigation = null;
                try { await page.goto(failure.url, { waitUntil: 'domcontentloaded', timeout: 15000 }); }
                catch { addDiagnostic(requestErrors, 'The page could not be reloaded after the temporary gateway error.'); }
            }
            return retries;
          };
          const failureMessage = (failure: PageNavigation, retries: number) => `The destination returned HTTP ${failure.status} for ${new URL(failure.url).pathname}.${retries ? ` The page lookup was retried ${retries} time${retries === 1 ? '' : 's'} and is still unavailable.` : ''}${GATEWAY_ERRORS.has(failure.status) && !sent ? ' This is a destination gateway failure; try again later.' : ''}`;
          const initialRetries = await recoverGateway(true);
          const initialFailure = pageFailure();
          if (initialFailure) {
              currentUrl = page.url();
              const snapshot = await stepSnapshot(page, 'button');
              observation = { step: 1, url: currentUrl, title: snapshot.title, headings: snapshot.headings, alerts: snapshot.alerts, blockers: snapshot.blockers, forms: snapshot.forms };
              return handoff(failureMessage(initialFailure, initialRetries), [failureMessage(initialFailure, initialRetries), ...snapshot.blockers]);
          }
          let context: { websiteVerified?: boolean; freeConfirmed?: boolean; keepHumanValues?: boolean } = {};
          let humanHandoffRechecked = false;
          const visited = new Set<string>();
          let authenticationBlockedLookup: string | undefined;
          const resumedLookups = new Set<string>();
          let feedback = '';
          let controlResult: FormObservation['controlResult'];
          let clickable: ClickableElement[] = [];
          const challengeWaited = new Set<string>();
          const inspectedShells = new Set<string>();
          let reviewPaused = false;
          for (let turn = 0; turn < (options.decide ? input.accountAccess ? 28 : 18 : 6); turn++) {
            try {
            canHandoff = true;
            if (steps.length >= (input.accountAccess ? 10 : 6) || Date.now() > deadline - 15_000) return handoff('Reached the step or time limit. Finish the remaining steps manually.');
            operating = 'inspect the current form';
            currentUrl = page.url();
            if (new URL(currentUrl).origin !== new URL(input.url).origin) return handoff('The flow left the destination site. Finish it manually.');
            const script = steps.length || input.accountAccess || context.keepHumanValues ? IN_FLOW_SCRIPT : PUBLIC_FORMS_SCRIPT;
            let forms = await page.evaluate<PublicForm[]>(script);
            const inspectionKey = steps.length + '|' + currentUrl;
            if (!checkingReceipt && !forms.length && !inspectedShells.has(inspectionKey)) {
                inspectedShells.add(inspectionKey);
                forms = await settleListingPage(page, script, deadline, new URL(input.url).origin, forms);
                if (currentUrl !== page.url()) continue;
            }
            const evidence = await page.evaluate<Pick<FormObservation,'title'|'headings'|'alerts'|'blockers'>>(PAGE_EVIDENCE_SCRIPT);
            const accountEvidence = input.accountAccess || account ? await page.evaluate<NonNullable<FormObservation['account']>>(ACCOUNT_EVIDENCE_SCRIPT) : undefined;
            if (accountEvidence && account) {
                if (accountEvidence.emailVerified) account.status = 'verified';
                else if (accountEvidence.verificationPending) account.status = 'verification_pending';
                else if (accountEvidence.signedIn && account.status !== 'verified') account.status = 'signed_in';
                // Only an observed authentication success can re-enable the exact blocked GET.
                // POST fingerprints are never removed, even after registration or verification.
                if (authenticationBlockedLookup && !accountEvidence.verificationPending && (accountEvidence.signedIn || accountEvidence.emailVerified)) {
                    visited.delete(authenticationBlockedLookup);
                    resumedLookups.add(authenticationBlockedLookup);
                    authenticationBlockedLookup = undefined;
                }
            }
            // Runs after form inspection so listed fields, buttons and picker options are already tagged and skipped.
            clickable = options.decide && !checkingReceipt ? await page.evaluate<ClickableElement[]>(CLICKABLE_ELEMENTS_SCRIPT).catch(() => []) : [];
            const hasListingFields = forms.some(form => form.fields.some(field =>
                field.type === 'url' || /website|company.?name|listing.?description/i.test(field.name)));
            const accountLanding = /\b(?:my account|account dashboard|my dashboard)\b/i.test([evidence.title, ...evidence.headings].join(' '));
            if (input.accountAccess && !listingSent && !unidentifiedWrite && !returnedToListing && !checkingReceipt &&
                !evidence.blockers.length && !evidence.alerts.length && !hasListingFields &&
                (accountLanding || (!forms.length && !clickable.length)) &&
                (accountEvidence?.signedIn || accountEvidence?.emailVerified) && !accountEvidence.verificationPending && currentUrl !== input.url) {
                const dashboard = await page.evaluate<ReceiptInspection>(RECEIPT_INSPECTION_SCRIPT);
                const confirmed = confirmedReceiptEntry(dashboard, input.companyName, input.targetUrl);
                if (confirmed) return { ...result('submitted', 'The account already shows this listing.'), confirmation: confirmed,
                    progress: /pending|awaiting/i.test(confirmed) ? 'awaiting_moderation' : 'receipt_confirmed' };
                const draft = matchingDraft(dashboard, input.companyName, new URL(input.url).origin);
                if (!draft && dashboard.entries.some(entry => entry.label.trim().toLowerCase() === input.companyName.trim().toLowerCase() && /\bdraft\b/i.test(entry.text))) {
                    return handoff('The account shows an existing draft for this company. Open that draft in the retained browser to continue it.');
                }
                returnedToListing = true; armedAction = ''; clicking = false;
                continuation = undefined;
                feedback = draft ? 'Account access is separate from listing submission. Continue the existing draft.' : 'Account access is separate from listing submission. Returned to the approved listing URL to complete its form.';
                await page.goto(draft ?? input.url, { waitUntil: 'domcontentloaded', timeout: 15000 });
                continue;
            }
            observation = { step: steps.length + 1, url: currentUrl, forms, ...evidence, ...(feedback ? { feedback } : {}), ...(controlResult ? {controlResult} : {}), ...(continuation ? { continuation: {
                afterStep: continuation.afterStep, button: continuation.button,
                candidateForms: forms.flatMap((form, index) => continuation!.candidates.includes(publicFormStepKey(form)) ? [index] : []),
            } } : {}) };
            if (accountEvidence) observation.account = { ...accountEvidence, enabled: true, ...(account ? { receipt: account } : {}) };
            if (clickable.length) observation.elements = clickable.map(({ index, label, role, state }) => ({ index, label, role, ...(state ? { state } : {}) }));
            if (checkingReceipt) {
                const inspection = await page.evaluate<ReceiptInspection>(RECEIPT_INSPECTION_SCRIPT);
                inspection.links = inspection.links.filter(link => safeReceiptLink(link.url, new URL(input.url).origin) && !receiptPages.has(link.url));
                observation.receiptCheck = inspection;
                const confirmed = confirmedReceiptEntry(inspection, input.companyName, input.targetUrl);
                if (confirmed && !pageFailure() && !evidence.blockers.length && !evidence.alerts.length) {
                    stop = undefined;
                    return { ...result('submitted', 'The account page confirms this company’s listing after your intervention.'), confirmation: confirmed,
                        progress: /pending|awaiting/i.test(confirmed) ? 'awaiting_moderation' : 'receipt_confirmed' };
                }
                if (receiptPages.size >= 4 || !options.decide) return handoff('The existing listing could not be confirmed from the account pages. The same browser is retained so you can inspect it; no submission was repeated.');
            }
            controlResult = undefined;
            const blockers = evidence.blockers.filter(reason => !(input.accountAccess && accountBlocker(reason)));
            // Many checks (Cloudflare "Just a moment", managed Turnstile) clear by themselves in a real browser.
            // Wait for that once per page; never interact with the challenge.
            const challenge = (reasons: string[]) => reasons.some(reason => /captcha|challenge/i.test(reason));
            if ((challenge(blockers) || forms.some(form => challenge(form.blocked))) && !challengeWaited.has(currentUrl) && Date.now() < deadline - 30_000) {
                challengeWaited.add(currentUrl);
                for (let waited = 0; waited < 10; waited++) {
                    await page.waitForTimeout(1000);
                    const again = await page.evaluate<Pick<FormObservation,'blockers'>>(PAGE_EVIDENCE_SCRIPT).catch(() => ({ blockers: ['pending'] }));
                    const againForms = await page.evaluate<PublicForm[]>(script).catch(() => forms);
                    if (!challenge(again.blockers) && !againForms.some(form => challenge(form.blocked))) break;
                }
                continue;
            }
            if (blockers.length) return handoff(blockers.join(' '), blockers);
            // File widgets often sit outside the list of visible fields. Stage public assets before
            // asking the model for help. This never arms a POST or changes the final-send checks.
            if (!checkingReceipt && !listingSent && !unidentifiedWrite && !pageFailure() && hasListingFields &&
                new URL(currentUrl).origin === new URL(input.url).origin) {
                const listings = forms.filter(form => !form.transport && !form.blocked.length &&
                    new URL(form.action).origin === new URL(input.url).origin &&
                    form.fields.some(field => field.type === 'url' || /website/i.test(field.name)) &&
                    !/checkout|credit card|payment required|card number|billing/i.test(form.text));
                if (listings.length === 1) {
                    const form = listings[0];
                    const key = currentUrl + ' ' + form.selector;
                    if (!stagedImages.has(key)) {
                        try {
                            const selected = await fillGallery(page,form.selector,input,publicUrl,options);
                            if (selected.length) {
                                stagedImages.set(key, 'Image controls on this page: ' + selected.join(', ') + '. Do not ask for these images again. This does not confirm submission.');
                                continue; // Reinspect after the widget updates its previews.
                            }
                        } catch (error) {
                            stagedImages.set(key, error instanceof Error ? error.message : 'Check the image previews.');
                        }
                    }
                    if (stagedImages.has(key)) observation.feedback = [observation.feedback,stagedImages.get(key)].filter(Boolean).join(' ');
                }
            }
            const candidates = forms.map(form => ({ form, ...preparePublicForm(form, input, context) }));
            if (!checkingReceipt && !listingSent && !unidentifiedWrite && !continuation && !pageFailure() && candidates.length === 1) {
                const candidate = candidates[0];
                if (candidate.freeConfirmed && candidate.websiteVerified && !candidate.form.blocked.length &&
                    candidate.problems.every(problem => problem.endsWith('no verified value is available.') || problem === 'No usable submission button was found.')) {
                    operating = 'verify the listing screenshot';
                    try {
                        if (await screenshotUpload.attach(page, candidate.form.selector, input, publicUrl, options)) {
                            const message = 'Screenshot already uploaded and confirmed by the site. Continue without mapping or requesting another screenshot.';
                            if (!filled.has('Screenshot')) {
                                filled.set('Screenshot', 'Upload confirmed');
                                feedback = message;
                                // The widget may have enabled Continue or revealed new controls.
                                continue;
                            }
                            observation.feedback = [feedback, message].filter(Boolean).join(' ');
                        }
                    } catch (error) {
                        return handoff(error instanceof Error ? error.message : 'The screenshot could not be verified.');
                    }
                }
            }
            const ready = candidates.filter(candidate => !candidate.problems.length);
            let selected = ready[0];
            let selectedAccountMode: DirectoryAccountMode | undefined;
            let credentials: AccountSecret['credentials'];
            if (options.decide) {
                observation.exactFill = true;
                const view = menuObservation(observation,input,menuQuery);
                const proposed = formDecisionSchema.safeParse(await options.decide(redact(view)));
                if (Date.now() > deadline - 15_000) return handoff('The form-understanding time budget was reached before another browser action.');
                if (!proposed.success) { feedback = 'The model returned an invalid action. Choose an observed control and approved source.'; continue; }
                const decision = bindMenuDecision(proposed.data,view,observation);
                menuQuery = undefined;
                if (decision.action === 'handoff') {
                    if (/^A team member requested control|^Automation paused/.test(decision.reason)) return handoff(decision.reason);
                    // Right after a person's turn, a handoff usually means the model missed what they filled in.
                    // Point at those fields once before stopping again.
                    const humanFilled = context.keepHumanValues && !humanHandoffRechecked ? observation.forms.flatMap(form => form.fields.filter(field => field.filled || field.checked).map(field => field.question || field.label || field.name)) : [];
                    if (humanFilled.length) {
                        humanHandoffRechecked = true;
                        feedback = `Do not hand off for something the person already did. These are already filled or chosen by the person: ${[...new Set(humanFilled)].slice(0, 12).join('; ')}. Treat any human check among them as answered. Leave optional blanks alone. Answer any remaining required radio questions with choose, then advance with the observed submit button, mapping only empty fields. Hand off only for a remaining empty required field you cannot fill.`;
                        continue;
                    }
                    if (context.keepHumanValues && !humanHandoffRechecked && !checkingReceipt && (clickable.length || forms.length)) {
                        humanHandoffRechecked = true;
                        feedback = 'Inspect the current URL, headings, form fields and navigation after the human handoff. Use an observed listing entry link or continue the current form when the next action is supported. If still blocked, identify the exact outstanding requirement on this page.';
                        continue;
                    }
                    return handoff(decision.reason);
                }
                if (decision.action === 'wait') { await page.waitForTimeout(1500); continue; }
                const invalidDecision=validateFormDecision(proposed.data,view,input);
                if(invalidDecision){feedback=invalidDecision;continue;}
                if (decision.action === 'click') {
                    // Generic element clicks cover custom widgets. They never arm a form POST; the request policy still
                    // refuses every write except one exact reactive call matching the element's own wire:click.
                    const element = clickable[decision.element];
                    const fresh = await page.evaluate<ClickableElement[]>(CLICKABLE_ELEMENTS_SCRIPT).catch(() => []);
                    const current = element && fresh.find(item => item.label === element.label && item.role === element.role);
                    if (!current) { feedback = 'That element is no longer on the page. Reassess the current controls.'; continue; }
                    operating = `click “${current.label}”`;
                    armedAction = ''; clicking = false;
                    const before = await page.evaluate<string>(`location.href + '|' + document.body.innerText.length + '|' + document.querySelectorAll('*').length`).catch(() => '');
                    const endpoint = current.transport && current.componentId ? await page.evaluate<string | null>(`document.querySelector('script[data-update-uri]')?.getAttribute('data-update-uri') ?? null`) : null;
                    if (endpoint && current.transport && current.componentId) reactiveLookup = { url: new URL(endpoint, page.url()).href, scope: { componentId: current.componentId, ...current.transport } };
                    let how: string;
                    try { how = await clickWithFallback(page, current.selector); await page.waitForLoadState('domcontentloaded', { timeout: 5000 }).catch(() => undefined); await page.waitForTimeout(800); }
                    finally { reactiveLookup = undefined; }
                    const after = await page.evaluate<string>(`location.href + '|' + document.body.innerText.length + '|' + document.querySelectorAll('*').length`).catch(() => '');
                    controlResult = { action: 'click', element: decision.element, verified: after !== before };
                    feedback = after !== before ? '' : `Clicking “${current.label}”${how === 'coordinates' ? ' (by position)' : ''} changed nothing visible. Try another control or explain what is missing.`;
                    continue;
                }
                if (decision.action === 'inspect_receipt') {
                    const link = observation.receiptCheck!.links[decision.link];
                    const fresh = await page.evaluate<ReceiptInspection>(RECEIPT_INSPECTION_SCRIPT);
                    if (!fresh.links.some(current => current.url === link.url && current.label === link.label) || !safeReceiptLink(link.url, new URL(input.url).origin)) return handoff('The account inspection link changed. No new submission was attempted.');
                    receiptPages.add(link.url);armedAction='';clicking=false;
                    await page.goto(link.url,{waitUntil:'domcontentloaded',timeout:15000});
                    continue;
                }
                if (decision.action === 'open_account') {
                    const link = observation.account!.links[decision.link];
                    const fresh = await page.evaluate<NonNullable<FormObservation['account']>>(ACCOUNT_EVIDENCE_SCRIPT);
                    if (!fresh.links.some(current => current.url === link.url && current.label === link.label) || !safeAccountLink(link.url, new URL(input.url).origin) || accountPages.has(link.url)) return handoff('The account link changed or was already visited. No repeated account action was attempted.');
                    accountPages.add(link.url); armedAction = ''; clicking = false;
                    await page.goto(link.url, { waitUntil: 'domcontentloaded', timeout: 15000 });
                    continuation = undefined; approvedContinuation = undefined; feedback = ''; continue;
                }
                if (decision.action === 'verify_account') {
                    if (++verificationAttempts > 2) return handoff('Account verification did not finish. Check the selected submission inbox; no new registration was attempted.');
                    const verification = options.takeAccountSecret?.()?.verification;
                    if (!verification) return handoff('A matching account verification message has not arrived in the submission inbox.');
                    credentialPhase = true;
                    if (verification.kind === 'link') {
                        if (!safeAccountLink(verification.url, new URL(input.url).origin) || !await publicUrl(verification.url)) return handoff('The verification link is not on the approved directory.');
                        const beforeVerification = await stepSnapshot(page, 'button');
                        secrets.set(verification.url, new URL(input.url).origin + '/');
                        for (const value of new URL(verification.url).searchParams.values()) if (value.length >= 6) secrets.set(value, '[redacted]');
                        for (const part of new URL(verification.url).pathname.split('/')) if (/^[A-Za-z0-9_-]{16,}$/.test(part)) secrets.set(part, '[redacted]');
                        armedAction = ''; clicking = false;
                        const response = await page.goto(verification.url, { waitUntil: 'domcontentloaded', timeout: 15000 });
                        if (response && response.status() >= 400) return handoff('The directory rejected the email verification link. Check the submission inbox.');
                        currentUrl = page.url();
                        const verified = await page.evaluate<NonNullable<FormObservation['account']>>(ACCOUNT_EVIDENCE_SCRIPT);
                        account ??= { email: input.contactEmail!, origin: new URL(input.url).origin, status: 'verification_pending', passwordManaged: false };
                        if (verified.emailVerified) account.status = 'verified';
                        else if (verified.signedIn && !verified.verificationPending) account.status = 'signed_in';
                        else return handoff('The verification link opened, but the directory did not confirm account verification or sign-in.');
                        if (listingSent) {
                            const afterVerification = await stepSnapshot(page, 'button');
                            const received = submissionConfirmation(beforeVerification.text, afterVerification.text);
                            if (received && !afterVerification.blockers.length && !afterVerification.alerts.length) return redact({ ...result('submitted', 'The destination confirmed account access and receipt of the listing.'), confirmation: received });
                        }
                        continuation = undefined; approvedContinuation = undefined; feedback = ''; continue;
                    }
                    secrets.set(verification.code, '[redacted]');
                    const codeForm = forms[decision.form!], field = codeForm.fields[decision.field!], button = codeForm.buttons![decision.button!];
                    const chosen = { ...codeForm, button: button.selector, action: button.action, method: button.method, step: 'continue' as const };
                    const prepared = preparePublicForm(chosen, input, { websiteVerified: true, freeConfirmed: true, mappedValues: { [field.selector]: verification.code } });
                    if (prepared.problems.length || chosen.method !== 'post') return handoff(prepared.problems.join(' ') || 'Verification requires a supported POST form.');
                    selected = { form: chosen, ...prepared };
                    selectedAccountMode = 'sign_in';
                    account ??= { email: input.contactEmail!, origin: new URL(input.url).origin, status: 'verification_pending', passwordManaged: false };
                } else {
                const form = forms[decision.form];
                if (!form) { feedback = 'That form index does not exist.'; continue; }
                if (approvedContinuation && publicFormStepKey(form) !== approvedContinuation) { feedback = 'Use the listing continuation the planner reviewed, not another form on the page.'; continue; }
                const fresh = await page.evaluate<PublicForm[]>(script);
                if (!fresh[decision.form] || (decision.action==='advance' || decision.action==='continue_flow' ? publicFormChanges(form,fresh[decision.form]).length>0 : controlShape(fresh[decision.form]) !== controlShape(form))) { feedback = 'The page changed while it was being interpreted. Reassess the current controls.'; continue; }
                const formBlockers = form.blocked.filter(reason => !(['account','inspect','choose'].includes(decision.action) && input.accountAccess && accountBlocker(reason)));
                if (formBlockers.length) return handoff(formBlockers.join(' '), formBlockers);
                if (decision.action === 'fill_known') {
                    let count = 0;
                    for (const index of decision.fields) {
                        const latest = await page.evaluate<PublicForm[]>(script);
                        const current = latest[0];
                        const check = { ...observation, forms: latest, url: page.url() };
                        const original = publicFact(observation, input, index);
                        if (!original || !current || check.url !== currentUrl || publicFormChanges(form, current).length ||
                            publicFact(check, input, index) !== original) break;
                        const report = await prefillHumanFields(page, [current], input, true, current.fields[index].selector);
                        if (report.filled.length !== 1) break;
                        count++;
                    }
                    feedback = count === decision.fields.length ? '' : 'The page changed or did not retain a value. Check current fields before continuing.';
                    continue;
                }
                if(decision.action==='prefill'){
                    const current=fresh[decision.form];
                    const field=current.fields[decision.field];
                    const problem=validateFormDecision(decision,{...observation,forms:fresh},input);
                    if(problem || !field || publicFormChanges(form,current).length){
                        feedback=problem||'The form changed before the field could be filled.';
                        continue;
                    }
                    const report=await prefillHumanFields(page,[current],input,true,field.selector);
                    feedback=report.filled.length===1?'One approved field was filled and verified. Recheck remaining requirements.':'The field could not be verified. Recheck the current controls.';
                    continue;
                }
                if (decision.action === 'account') {
                    if (accountAttempts.has(decision.mode)) return handoff('This account step was already attempted. Recover the account through its inbox instead of repeating registration or sign-in.');
                    credentials = options.takeAccountSecret?.()?.credentials;
                    if (!credentials) return handoff('The account credential service could not provide a saved login.');
                    secrets.set(credentials.password, '[redacted]'); credentialPhase = true;
                    const button = form.buttons![decision.button];
                    const chosen = { ...form, action: button.action, method: button.method, button: button.selector, step: 'continue' as const };
                    const prepared = prepareAccountForm(chosen, input, decision.mode, credentials);
                    if (prepared.problems.length) return handoff(prepared.problems.join(' '), prepared.problems);
                    selected = { form: chosen, ...prepared }; selectedAccountMode = decision.mode;
                    accountAttempts.add(decision.mode);
                    account = { email: input.contactEmail!, origin: new URL(input.url).origin, status: 'needs_attention', passwordManaged: form.fields.some(field => field.type === 'password') };
                } else {
                if (decision.action === 'continue_flow') {
                    // This decision never clicks or sends anything. The next turn works through the reviewed form.
                    const previous = steps.find(step => step.number === continuation!.afterStep);
                    if (previous) { previous.kind = 'continue'; previous.outcome = 'advanced'; }
                    approvedContinuation = publicFormStepKey(form);
                    continuation = undefined;
                    feedback = '';
                    continue;
                }
                const sources = formSources(input);
                if (decision.action === 'choose' && form.fields[decision.field]?.type === 'radio') {
                    const field = form.fields[decision.field], current = fresh[decision.form]?.fields[decision.field];
                    const problem = radioChoiceProblem(field);
                    if (problem || !current || current.type !== 'radio' || current.label !== field.label) { feedback = problem ?? `${field.label}: that radio button changed. Inspect the form again.`; continue; }
                    operating = `answer “${field.question || field.label}” with “${field.label}”`;
                    const radio = page.locator(field.selector);
                    // Styled radios often hide the input behind their label; fall back to the element's own click.
                    await radio.check({ timeout: 5000 }).catch(() => page.evaluate(`document.querySelector(${JSON.stringify(field.selector)})?.click()`));
                    const checked = await page.evaluate<boolean>(`!!document.querySelector(${JSON.stringify(field.selector)})?.checked`);
                    controlResult = { action: 'choose', form: decision.form, field: decision.field, verified: checked };
                    if (checked) { filled.set((field.question || field.name || 'Choice').slice(0, 120), field.label); feedback = ''; }
                    else feedback = `${field.label}: the site did not confirm this answer was selected.`;
                    continue;
                }
                if (decision.action === 'inspect' || decision.action === 'choose') {
                    const field = form.fields[decision.field];
                    if (!field || !['combobox','select'].includes(field.type)) { feedback = 'That control is not a supported dynamic picker or select.'; continue; }
                    if (decision.action === 'inspect') {
                        if (field.type === 'select') {
                            menuQuery={form:decision.form,field:decision.field,search:decision.search?.trim()??'',offset:decision.offset??0};
                            feedback = 'Read the refreshed menu. Choose a relevant visible option by its new index or refine the search.';
                            controlResult={action:'inspect',form:decision.form,field:decision.field,verified:true,searched:!!menuQuery.search};
                            continue;
                        }
                        const search = decision.search?.trim();
                        const searchProblem = search ? searchTermProblem(search, decision.source, input) : null;
                        if (searchProblem) { feedback = `${field.label}: ${searchProblem}`; continue; }
                        operating = `open the “${field.label || field.name}” picker`;
                        await page.keyboard.press('Escape');
                        await clickWithFallback(page, field.selector);
                        let loaded: Awaited<ReturnType<typeof settlePicker>>;
                        // Type the term; if the widget ignores a programmatic fill, type key by key; if nothing
                        // matches, retry with the longest single words of the term. The model then picks from real options.
                        const terms = search ? [search, ...search.split(/\s+/).filter(word => word.length >= 4 && word.toLowerCase() !== search.toLowerCase()).sort((a, b) => b.length - a.length).slice(0, 2)] : [''];
                        let used = '';
                        for (const term of terms) {
                            try {
                                if (term && form.transport) reactiveLookup = { url: form.action, scope: { componentId: form.transport.componentId, field: field.name, value: term } };
                                const control = page.locator(field.selector);
                                if (term) await control.fill(term, { timeout: 5000 });
                                loaded = await settlePicker(page, script, form.selector, field.selector, deadline);
                                if (term && !loaded?.options.length && !loaded?.picker?.loading && loaded) {
                                    await control.fill('', { timeout: 5000 });
                                    await control.pressSequentially(term, { delay: 60, timeout: 10000 });
                                    loaded = await settlePicker(page, script, form.selector, field.selector, deadline);
                                }
                            } finally { reactiveLookup = undefined; }
                            used = term;
                            if (loaded?.options.length || loaded?.picker?.loading || Date.now() > deadline - 40_000) break;
                        }
                        const closest = loaded?.options.length && used ? closestOption(loaded.options, used, `${input.companyName} ${input.description}`) : undefined;
                        controlResult={action:'inspect',form:decision.form,field:decision.field,verified:Boolean(loaded?.options.length),searched:Boolean(search),...(used?{search:used}:{}),...(closest!==undefined?{closest}:{})};
                        feedback=loaded?.options.length?(used&&used!==search?`${field.label}: “${search}” found nothing, so “${used}” was searched instead.`:''):`${field.label}: ${loaded?.picker?.loading?'options are still loading; wait and inspect again':search?`no choices appeared for “${search}”${terms.length>1?' or its main words':''}; try a broader category word that describes this business (for example its industry or audience)`:'no choices are visible yet; search this picker with a word describing this business'}.`;
                    } else {
                        const option = field.options[decision.option];
                        const currentOptions=fresh[decision.form].fields[decision.field]?.options??[];
                        const matches=currentOptions.filter(candidate=>candidate.value===option.value&&candidate.label===option.label);
                        if (field.type==='select' && (!option.value || currentOptions.filter(c=>c.value===option.value).length!==1 ||
                            fresh[decision.form].fields[decision.field].filled)) {
                            feedback='The selection is empty, ambiguous or already filled. Check the current choices.';continue;
                        }
                        if(matches.length!==1){feedback=`${field.label}: “${option.label}” is no longer a unique visible option. Inspect/search again before choosing.`;continue;}
                        const currentOption=matches[0];
                        operating = `select “${option.label}” in “${field.label || field.name}”`;
                        if(form.transport && currentOption.transport)reactiveLookup={url:form.action,scope:{componentId:form.transport.componentId,...currentOption.transport}};
                        let selected: boolean | undefined;
                        try {
                        if (field.type === 'select') await page.locator(field.selector).selectOption({ value: currentOption.value }, { timeout: 5000 });
                        else if (currentOption.selector) await clickWithFallback(page, currentOption.selector);
                        else { feedback = 'The picker has no verified clickable option.'; continue; }
                        if (field.type === 'select') {
                            selected = await page.evaluate<boolean>(`document.querySelector(${JSON.stringify(field.selector)})?.value === ${JSON.stringify(currentOption.value)}`);
                            if(selected) verifiedSelections.set(JSON.stringify([currentUrl,steps.length,form.action,field.selector,field.name]),option);
                        }
                        else {
                            const settled = await settlePicker(page,script,form.selector,field.selector,deadline,option.label);
                            // Many pickers replace the search box with the chosen value (eBool shows "Content Marketing Software · Change").
                            selected = settled?.selectedLabels?.includes(option.label) || await page.evaluate<boolean>(`(() => {
                                const clean = t => String(t || '').replace(/\\s+/g, ' ').trim(), want = ${JSON.stringify(option.label)};
                                const input = document.querySelector(${JSON.stringify(field.selector)});
                                if (input && clean(input.value) === want && input.getAttribute('aria-expanded') !== 'true') return true;
                                const labels = [...document.querySelectorAll('label,legend')].filter(l => clean(l.textContent) === ${JSON.stringify(field.label)});
                                if (labels.length !== 1) return false;
                                const box = labels[0].parentElement;
                                return !!box && clean(box.innerText).includes(want) && !box.querySelector('[data-nucleas-public-option],[role="option"]') && (!input || !box.contains(input));
                            })()`).catch(() => false);
                        }
                        } finally { reactiveLookup=undefined; }
                        controlResult={action:'choose',form:decision.form,field:decision.field,verified:Boolean(selected)};
                        if(selected){filled.set(field.label,[...new Set([...(field.selectedLabels??[]),option.label])].join(', '));await page.keyboard.press('Escape');feedback='';}
                        else feedback=`${field.label}: the site did not confirm “${option.label}” was selected. Inspect the picker again; a click alone is not a saved choice.`;
                    }
                    continue;
                }
                const button = form.buttons?.[decision.button];
                if (!button) { feedback = 'That button index was not observed.'; continue; }
                const mappedValues: Record<string,string> = {};
                for (const field of form.fields) {
                    const chosen=verifiedSelections.get(JSON.stringify([currentUrl,steps.length,form.action,field.selector,field.name]));
                    if (chosen && field.type==='select' && !field.filled && field.options.some(o=>o.value===chosen.value&&o.label===chosen.label)
                        && await page.evaluate<boolean>(`document.querySelector(${JSON.stringify(field.selector)})?.value === ${JSON.stringify(chosen.value)}`)) mappedValues[field.selector]=chosen.value;
                }
                let invalid = false;
                for (const mapping of decision.mappings) {
                    const field = form.fields[mapping.field];
                    if (!field) { invalid = true; break; }
                    if (field.selector in mappedValues) {
                        if ('option' in mapping && mapping.option!==undefined && field.options[mapping.option]?.value!==mappedValues[field.selector]) invalid=true;
                        continue;
                    }
                    // A written answer was checked by validateFormDecision against the approved facts (no new links or figures).
                    if ('text' in mapping) { mappedValues[field.selector] = mapping.text; continue; }
                    const source = sources[mapping.source];
                    const option = mapping.option === undefined ? undefined : field?.options[mapping.option];
                    if (!source || mapping.option !== undefined && !option) { invalid = true; break; }
                    mappedValues[field.selector] = option?.value ?? source.value;
                }
                if (invalid) { feedback = 'A mapping used a missing or duplicate field, source or option.'; continue; }
                const chosen = { ...form, button: button.selector, action: button.action, method: button.method, step: button.step };
                const prepared = preparePublicForm(chosen, input, { ...context, mappedValues });
                if (prepared.problems.length) { feedback = prepared.problems.join(' '); continue; }
                selected = { form: chosen, ...prepared };
                }
                }
            } else if (ready.length !== 1) {
                const reasons = candidates.flatMap(candidate => candidate.problems);
                const message = ready.length > 1 ? 'More than one matching submission form was found.' : reasons.join(' ').slice(0,1000) || (evidence.alerts.length ? evidence.alerts.join(' ') : `No usable submission form was visible on “${evidence.title || 'the next page'}”.`);
                return handoff(message, reasons.length ? reasons : [message]);
            }
            const { form, values, websiteVerified, freeConfirmed } = selected;
            const fingerprint = publicFormStepKey(form);
            if (visited.has(fingerprint)) return handoff('The form returned to an earlier step. No repeated submission was attempted.');
            for (const field of values) {
                if (Date.now() > deadline - 25_000) return handoff('The step limit or time budget was reached. Finish the remaining fields manually.');
                const control = listingControl(page, field);
                operating = `fill “${field.label || field.name}”`;
                if (await control.count() !== 1) return handoff('The form changed while preparing the submission.');
                if(field.type==='file')await control.setInputFiles(await submissionAsset(field.value,publicUrl,form.fields.find(item=>item.selector===field.selector)?.accept,fetch,/screen[ _-]?shot|banner|cover/i.test(field.label+" "+field.name)),{timeout:10000});
                else if (field.type === 'select') await control.selectOption({ value: field.value }, { timeout: 5000 });
                else await control.fill(field.value, { timeout: 5000 });
            }
            const current = await page.evaluate<PublicForm[]>(script);
            const original = forms.find(candidate => candidate.selector === form.selector);
            const currentForm = current.find(candidate => candidate.selector === form.selector);
            const changes = publicFormChanges(original, currentForm);
            if (changes.length || !currentForm) return handoff(changes.join(' '), changes);
            // Re-run policy against the current form, preserving the approved mapping and chosen button.
            const refreshed = { ...currentForm, button: form.button, action: form.action, method: form.method, step: form.step };
            const checked = selectedAccountMode && credentials ? prepareAccountForm(refreshed, input, selectedAccountMode, credentials) : preparePublicForm(refreshed, input, { ...context, ...(selectedAccountMode ? { websiteVerified: true, freeConfirmed: true } : {}), mappedValues: Object.fromEntries(values.map(field => [field.selector, field.value])) });
            if (checked.problems.length) return handoff(checked.problems.join(' '), checked.problems);
            const validation = await page.evaluate<string[]>(`(() => { const errors=[]; for (const field of ${JSON.stringify(currentForm.fields)}) { const el=document.querySelector(field.selector); if(!el) errors.push(field.label+': control disappeared.'); else if(field.type==='combobox' ? field.required && !field.selected : el.checkValidity && !el.checkValidity()) errors.push(field.label+': '+(el.validationMessage||'A required selection is missing.')); } for(const field of ${JSON.stringify(values)}) { const el=document.querySelector(field.selector); if(el && (field.type==='file'?!el.files?.length:(field.type==='richtext'?(el.contentDocument?.body ?? el).innerText:el.value)!==field.value)) errors.push(field.label+': the site changed or truncated the approved value.'); } return errors.slice(0,12); })()`);
            if (validation.length) return handoff(validation.join(' '), validation);
            // "Check each listing before it's sent": stop once with everything filled in, keeping this browser
            // for the person. Their Continue resumes here and sends; editing a field first is kept.
            if (input.reviewBeforeSubmit && !reviewPaused && !selectedAccountMode && form.step !== 'continue' && options.humanHandoff) {
                reviewPaused = true;
                for (const field of values) filled.set(field.label, field.value);
                return handoff('Ready for your review: required checks passed. Optional fields can stay blank. Check the page, then choose Continue automation to send it (or submit it yourself in the retained browser).', ['Waiting for your review before sending (this job is set to check each listing first).']);
            }
            armedAction = form.method === 'post' ? new URL(form.action).href : '';
            armedForm = form;
            const combinedAccountListing = Boolean(selectedAccountMode && form.fields.some(field => field.type === 'url' || field.type === 'textarea')
                && !humanAccountActions([form]).has(form.action));
            accountStep = Boolean(selectedAccountMode) && !combinedAccountListing;
            lookupNavigation = null;
            stepAction = form.action;
            stepSent = false;
            clicking = true;
            blockedRequests.length = 0;
            requestErrors.length = 0;
            operating = `activate “${form.buttons?.find(button=>button.selector===form.button)?.label || 'the submission button'}”`;
            // Use the same in-flow inspection before and after the click; unrelated forms already on
            // the page must not appear to be a newly reached step when inspection broadens in-flow.
            const prior = await stepSnapshot(page, form.button);
            approvedContinuation = undefined;
            // Form inspection retags supported controls and omits disabled buttons. Keep this independent marker
            // so a temporarily disabled Continue cannot masquerade as a new form while async navigation is pending.
            await page.evaluate(`(() => { document.querySelectorAll('[data-nucleas-activated]').forEach(el => el.removeAttribute('data-nucleas-activated')); document.querySelector(${JSON.stringify(form.button)})?.setAttribute('data-nucleas-activated', 'true'); })()`);
            // A pause during filling, validation or review has not attempted this action.
            // Mark before clicking so even an ambiguous click timeout cannot replay it.
            visited.add(fingerprint);
            await page.locator(form.button).click({ timeout: 10000 });
            let transition = await waitForStep(page, prior, form.button, deadline, () => stepSent && !selectedAccountMode, form.step === 'continue', snapshot => Boolean(pageFailure(snapshot)));
            armedAction = '';
            const retries = await recoverGateway(form.step === 'continue' && form.method === 'get', transition.snapshot);
            if (retries) transition = await waitForStep(page, prior, form.button, deadline, () => stepSent, form.step === 'continue', snapshot => Boolean(pageFailure(snapshot)));
            const latest = transition.snapshot;
            currentUrl = latest.url;
            observation = { step: steps.length + 1, url: currentUrl, title: latest.title, headings: latest.headings, alerts: latest.alerts, blockers: latest.blockers, forms: latest.forms };
            if (!selectedAccountMode) for (const field of values) filled.set(field.label, field.value);
            const httpFailure = pageFailure(latest);
            const stoppedByPage = Boolean(httpFailure) || latest.alerts.some(alert => !prior.alerts.includes(alert));
            const confirmation = httpFailure ? null : transition.confirmation;
            steps.push({ number: steps.length + 1, kind: form.step ?? 'submit', url: currentUrl, fields: values.map(v => v.label), outcome: confirmation ? 'confirmed' : form.step === 'continue' ? transition.advanced && !stoppedByPage ? 'advanced' : 'not_advanced' : 'unconfirmed' });
            if (transition.advanced && !stoppedByPage) observation.step = steps.length + 1;
            if (httpFailure) return handoff(failureMessage(httpFailure, retries), [failureMessage(httpFailure, retries), ...latest.blockers]);
            const nextAccount = input.accountAccess ? await page.evaluate<NonNullable<FormObservation['account']>>(ACCOUNT_EVIDENCE_SCRIPT) : undefined;
            if (!selectedAccountMode && nextAccount?.required && options.decide && latest.blockers.every(accountBlocker)) {
                if (resumedLookups.has(fingerprint)) return handoff(nextAccount.requirement || 'Account access did not resolve the submission requirement.');
                if (form.method === 'get') authenticationBlockedLookup = fingerprint;
                feedback = `${nextAccount.requirement} Resolve the account requirement before continuing; do not repeat the listing action. This notice does not confirm a saved listing.`;
                continuation = undefined; approvedContinuation = undefined; clicking = false;
                continue;
            }
            if (selectedAccountMode) {
                const auth = await page.evaluate<NonNullable<FormObservation['account']>>(ACCOUNT_EVIDENCE_SCRIPT);
                if (combinedAccountListing && form.step==='continue' && transition.advanced && !stoppedByPage) {
                    // Reviewing entered account details does not prove that an account exists yet.
                    context={websiteVerified,freeConfirmed};
                    continuation=undefined;approvedContinuation=undefined;feedback='The combined account and listing form advanced to review. Inspect this step and complete the remaining approved submission; account creation is not yet confirmed.';clicking=false;continue;
                }
                if (stepSent && account) account.status = auth.emailVerified ? 'verified' : auth.verificationPending ? 'verification_pending' : auth.signedIn ? 'signed_in' : selectedAccountMode === 'register' ? 'registration_sent' : 'needs_attention';
                if (stoppedByPage || !stepSent || !(transition.advanced || auth.verificationPending || auth.emailVerified || auth.signedIn)) return handoff(latest.alerts.join(' ') || 'The site did not confirm the account step. Use the submission inbox to recover access.');
                if (account?.status === 'needs_attention') return handoff('Sign-in was not confirmed. If the password was reset, reconnect the account rather than creating it again.');
                const received = listingSent && (account?.status === 'verified' || account?.status === 'signed_in') ? submissionConfirmation(prior.text, latest.text) : null;
                if (received) return redact({ ...result('submitted', 'The destination confirmed account access and receipt of the listing.'), confirmation: received });
                continuation = undefined; approvedContinuation = undefined; feedback = ''; clicking = false; continue;
            }
            if (confirmation) return redact({ ...result('submitted', 'The destination confirmed receipt. Publication may still require moderation.'), actionUrl: form.action, confirmation });
            const reasons = [...latest.blockers, ...latest.alerts, ...requestErrors, ...blockedRequests.map(request => `Nucleas blocked an unsupported request: ${request}.`)];
            if (form.step !== 'continue') {
                if (input.accountAccess && stepSent && (transition.advanced || latest.url !== prior.url || latest.text !== prior.text) && !stoppedByPage && latest.blockers.every(accountBlocker)) {
                    const auth = await page.evaluate<NonNullable<FormObservation['account']>>(ACCOUNT_EVIDENCE_SCRIPT);
                    if (auth.verificationPending || latest.blockers.some(accountBlocker)) { context = { websiteVerified, freeConfirmed }; continuation = undefined; clicking = false; feedback = ''; continue; }
                }
                const candidates = transition.advanced && !stoppedByPage && !latest.blockers.length && new URL(currentUrl).origin === new URL(input.url).origin
                    ? continuationFormIndexes(prior.forms, latest.forms, input.url).filter(index => !visited.has(publicFormStepKey(latest.forms[index]))) : [];
                if (candidates.length) {
                    continuation = { afterStep: steps.length, button: form.buttons?.find(button => button.selector === form.button)?.label ?? '', candidates: candidates.map(index => publicFormStepKey(latest.forms[index])) };
                    if (options.decide) {
                        context = { websiteVerified, freeConfirmed };
                        feedback = '';
                        clicking = false;
                        continue;
                    }
                }
                const stopped = handoff(reasons.join(' ') || (candidates.length
                    ? 'The site opened another form without confirming completion. It needs continuation review before another action; no second submission was attempted.'
                    : 'The button was activated, but the site did not confirm completion. No second submission was attempted. Check the destination before retrying.'));
                return { ...stopped, status: 'uncertain' };
            }
            if (stoppedByPage) return handoff(reasons.join(' '));
            if (!transition.advanced) return handoff(reasons.join(' ') || 'The destination did not advance after the button was activated and Nucleas waited for the form to change. No second click was attempted.');
            context = { websiteVerified, freeConfirmed };
            clicking = false;
            } catch (error) {
                if (!(error instanceof HumanHandoff) || !options.humanHandoff) throw error;
                canHandoff = false; armedAction = ''; clicking = false; credentialPhase = false;
                const beforeHuman = await stepSnapshot(page, 'button');
                const blocker = JSON.stringify([beforeHuman.url, steps.length, beforeHuman.headings, beforeHuman.alerts, beforeHuman.blockers,
                    actions.length, beforeHuman.forms.map(form => [publicFormStepKey(form), form.fields.map(f => [f.filled, f.selected, f.checked])])]);
                repeatedBlockers = blocker === previousBlocker ? repeatedBlockers + 1 : 0;
                previousBlocker = blocker;
                if (repeatedBlockers >= 2) return { ...error.receipt, message: 'The page still requires the same action after two handbacks. ' + error.receipt.message };
                if (checkingReceipt) {
                    const checkpoint = JSON.stringify([beforeHuman.url, beforeHuman.headings, beforeHuman.alerts, beforeHuman.blockers, beforeHuman.text]);
                    if (checkpoint === lastReceiptCheckpoint) return error.receipt;
                    lastReceiptCheckpoint = checkpoint;
                }
                if(!checkingReceipt){
                    error.receipt.fieldReport = await prefillHumanFields(page,beforeHuman.forms,input,context.keepHumanValues).catch(() => ({
                        filled: [], preserved: [], remaining: [], detail: 'The page changed before its fields could be verified.'
                    }));
                }
                if (context.keepHumanValues && beforeHuman.blockers.length && error.receipt.stop) {
                    const detail = 'The site still reports: ' + beforeHuman.blockers.join(' ');
                    error.receipt.stop.reasons = [...new Set([detail, ...error.receipt.stop.reasons])].slice(0,12);
                }
                verifiedSelections.clear();
                menuQuery=undefined;
                handoffAccountPage = beforeHuman.url;
                handoffAccountActions = humanAccountActions(beforeHuman.forms);
                let receipt = error.receipt;
                let fresh: StepSnapshot | undefined;
                humanWrote = false;
                humanAccountWrote = false;
                while (!fresh) {
                    humanPage = page;
                    humanControl = true;
                    let resumed = false;
                    try { resumed = await options.humanHandoff(page, receipt); }
                    finally { humanControl = false; humanPage = undefined; }
                    if (!resumed) return { ...receipt, handoff: undefined, message: 'The retained browser closed or its handoff limit was reached. ' + receipt.message };
                    deadline = Date.now() + FORM_TIMING.sessionMs;
                    operating = 'read the page selected during handoff';
                    currentUrl = page.url();
                    try {
                        fresh = await handbackSnapshot(page);
                    } catch (cause) {
                        const message = cause instanceof Error ? cause.message : '';
                        if (/target.*closed|browser.*closed/i.test(message)) return handoff('The browser closed during handback. Listing receipt could not be verified.');
                        const issue = /navigation|execution context|frame was detached/i.test(message)
                            ? 'The page changed during inspection.'
                            : 'The form reader could not inspect this document.';
                        observation = undefined;
                        receipt = handoff(issue + ' The read did not send any data. Let the selected page finish loading, then continue from this session.');
                    }
                }
                currentUrl = fresh.url;
                if (new URL(currentUrl).origin !== new URL(input.url).origin) return handoff('The selected page is outside the approved destination.');
                // Never reuse the stop reason from before the person took control.
                observation = { step: steps.length + 1, url: currentUrl, title: fresh.title, forms: fresh.forms, headings: fresh.headings, alerts: fresh.alerts, blockers: fresh.blockers };
                stop = undefined;
                operating = 'inspect account status on the selected page';
                const authentication = input.accountAccess || humanAccountWrote ? await page.evaluate<NonNullable<FormObservation['account']>>(ACCOUNT_EVIDENCE_SCRIPT) : undefined;
                if (authentication && input.contactEmail && (humanAccountWrote || authentication.signedIn || authentication.emailVerified)) {
                    account = { email: input.contactEmail, origin: new URL(input.url).origin, passwordManaged: false,
                        status: authentication.emailVerified ? 'verified' : authentication.verificationPending ? 'verification_pending' : authentication.signedIn ? 'signed_in' : 'needs_attention' };
                }
                const confirmation = submissionConfirmation(beforeHuman.text, fresh.text);
                if ((listingSent || unidentifiedWrite) && confirmation && !pageFailure(fresh) && !fresh.blockers.length && !fresh.alerts.length) return { ...result('submitted', 'The destination confirmed receipt after your intervention.'), confirmation };
                controlResult = undefined;
                context = { ...context, keepHumanValues: true };
                humanHandoffRechecked = false;
                if (!humanWrote && !listingSent && !unidentifiedWrite) {
                    continuation = undefined;
                    checkingReceipt = false;
                    if (!humanAccountWrote && fresh.url !== beforeHuman.url) {
                        context = { keepHumanValues: true };
                    }
                }
                if (unidentifiedWrite || (listingSent && !humanWrote && !continuation)) {
                    checkingReceipt = true;
                    continuation = undefined;
                    feedback = 'Check for a listing-specific receipt. A final or unidentified write was observed; do not send it again.';
                    continue;
                }
                if (humanWrote) {
                    const candidates = continuationFormIndexes(beforeHuman.forms, fresh.forms, input.url);
                    continuation = { afterStep: steps.length, button: 'Human intervention', candidates: candidates.map(index => publicFormStepKey(fresh.forms[index])) };
                    if (!candidates.length && listingSent) {
                        checkingReceipt = true; continuation = undefined;
                        feedback = 'A person may have completed the listing. Inspect the existing account/community/listing pages using inspect_receipt. Do not register, create or submit again. If evidence remains unclear, hand off while keeping this session available.';
                        continue;
                    }
                    checkingReceipt = false;
                }
                stop = undefined; feedback = humanAccountWrote
                    ? 'A person handled an account form. Account access is separate from listing submission. Re-inspect the current page and authentication evidence; continue toward the listing without repeating registration or earlier writes.'
                    : 'The person handed back the page they selected. Continue from the observed URL, forms and controls on this page; do not repeat earlier writes. Fields marked filled:true and checked choices were completed by the person (including any human check such as a math question or required questions); treat them as answered and do not hand off for them again. If the remaining required fields are filled or mappable, advance with the observed submit button, mapping only empty fields.';

            } finally { canHandoff = false; }
          }
          return handoff(feedback || (!options.decide && steps.length >= 6 ? 'Reached the six-step limit. Finish the remaining steps manually.' : 'Reached the form-understanding action limit. Finish the remaining steps manually.'));
        });
    } catch {
        return { ...handoff(sent || clicking ? `The browser could not finish trying to ${operating}. Check the destination before retrying.` : `The browser could not ${operating}. Use the recorded page and prepared entry.`), status: listingSent || unidentifiedWrite || clicking && !accountStep ? 'uncertain' : 'manual' };
    }
}
