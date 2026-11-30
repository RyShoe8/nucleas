import { lookup } from 'node:dns/promises';
import { openPage, type Options } from './adminForms';
import { isSafePublicHost, isSafePublicHttpsUrl } from '../../src/lib/ai/tools/ssrf';
import { preparePublicForm, publicSubmissionSchema, submissionConfirmation, type PublicForm, type PublicSubmissionResult } from '../../src/lib/submissions/publicForm';

/** Actual controls only. Selectors are created here, never accepted from model output. */
export const PUBLIC_FORMS_SCRIPT = String.raw`(() => {
    const visible = el => !!el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden';
    const clean = text => String(text || '').replace(/\s+/g, ' ').trim();
    const heading = clean([...document.querySelectorAll('h1,h2')].map(el => el.textContent).join(' '));
    const captcha = !!document.querySelector('[name*="captcha"], [class*="captcha"], iframe[src*="captcha"], [class*="turnstile"], [name="cf-turnstile-response"]');
    return [...document.forms].flatMap((form, index) => {
        const formText = clean(form.innerText).slice(0, 20000);
        const text = heading + ' ' + formText;
        if (!visible(form) || !/\b(?:add|submit|suggest|create)\b.{0,50}\b(?:site|website|listing|resource|business)\b|\bdirectory\s+(?:listing|submission)\b/i.test(text)) return [];
        form.setAttribute('data-nucleas-public-form', String(index));
        const root = '[data-nucleas-public-form="' + index + '"]';
        const controls = [...form.elements].filter(el => /^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName) && !el.disabled && !['hidden','submit','button','reset','image'].includes(el.type) && (visible(el) || ['checkbox','radio','file','password'].includes(el.type)));
        const fields = controls.map((el, n) => {
            el.setAttribute('data-nucleas-public-field', String(n));
            const label = clean([...(el.labels || [])].map(l => l.textContent).join(' ') || el.getAttribute('aria-label') || el.name).slice(0, 200);
            return { label, name: el.name, type: el.tagName === 'SELECT' ? 'select' : el.tagName === 'TEXTAREA' ? 'textarea' : (el.type || 'text'), required: el.required,
                selector: root + ' [data-nucleas-public-field="' + n + '"]', options: el.tagName === 'SELECT' ? [...el.options].filter(o => !o.disabled).map(o => ({ value: o.value, label: clean(o.text) })) : [] };
        });
        const buttons = [...form.elements].filter(el => (el.type === 'submit' || el.tagName === 'BUTTON' && !el.type) && visible(el));
        const button = buttons.length === 1 ? buttons[0] : null;
        if (button) button.setAttribute('data-nucleas-public-submit', 'true');
        const blocked = [];
        if (fields.length > 40) blocked.push('This form has too many controls for one supported submission.');
        if ([...form.elements].some(el => el.type === 'hidden' && /price|amount|payment|plan/i.test(el.name) && el.value && !/^(?:0(?:\.0+)?|free|basic)$/i.test(el.value))) blocked.push('The form contains a paid or unidentified plan selection.');
        if (captcha) blocked.push('This page has a CAPTCHA or bot challenge.');
        if (controls.some(el => el.type === 'password')) blocked.push('This page requires a login or account creation.');
        if (button && (button.formAction !== form.action || button.formMethod !== form.method) && (button.hasAttribute('formaction') || button.hasAttribute('formmethod'))) blocked.push('The submit button overrides the form destination.');
        return [{ selector: root, action: form.action, method: form.method.toLowerCase(), button: button ? root + ' [data-nucleas-public-submit="true"]' : '', text, fields, blocked }];
    }).slice(0, 10);
})()`;

/** One isolated session, one verified form, at most one POST. No stored account is used. */
export async function submitPublicListing(raw: unknown, options: Pick<Options, 'allowInsecure' | 'executablePath'> = {}): Promise<PublicSubmissionResult> {
    const input = publicSubmissionSchema.parse(raw);
    if (!options.allowInsecure && (!isSafePublicHttpsUrl(input.url) || !isSafePublicHttpsUrl(input.targetUrl))) throw Error('A public HTTPS destination and company URL are required.');
    let armedAction = '';
    let sent = false;
    let clicking = false;
    const deadline = Date.now() + 90_000;
    const resolved = new Map<string, Promise<boolean>>();
    const publicUrl = async (rawUrl: string) => {
        if (options.allowInsecure) return new URL(rawUrl).origin === new URL(input.url).origin;
        if (!isSafePublicHttpsUrl(rawUrl)) return false;
        const host = new URL(rawUrl).hostname;
        if (!resolved.has(host)) resolved.set(host, lookup(host, { all: true }).then(addresses => addresses.length > 0 && addresses.every(address => isSafePublicHost(address.address))).catch(() => false));
        return resolved.get(host)!;
    };
    const result = (status: PublicSubmissionResult['status'], message: string): PublicSubmissionResult => ({ status, message, url: input.url });
    try {
        if (!await publicUrl(input.url)) return result('manual', 'The destination could not be verified as a public site.');
        return await openPage({ url: input.url, baseUrl: new URL(input.url).origin, cookies: [] }, {
            ...options,
            requestPolicy: async (url, method) => {
                if (!await publicUrl(url)) return false;
                if (['GET', 'HEAD', 'OPTIONS'].includes(method)) return true;
                if (method !== 'POST' || !armedAction || new URL(url).href !== armedAction || sent) return false;
                sent = true;
                return true;
            },
        }, false, async page => {
            const forms = await page.evaluate<PublicForm[]>(PUBLIC_FORMS_SCRIPT);
            const candidates = forms.map(form => ({ form, ...preparePublicForm(form, input) }));
            const ready = candidates.filter(candidate => !candidate.problems.length);
            if (ready.length !== 1) return result('manual', ready.length > 1 ? 'More than one matching submission form was found.' : candidates[0]?.problems.join(' ').slice(0, 1000) || 'No supported public listing form was found. Use the prepared package.');
            const { form, values } = ready[0];
            const before = await page.evaluate<string>('document.body.innerText');
            for (const field of values) {
                if (Date.now() > deadline - 25_000) return result('manual', 'Preparing this form took too long. No submission was attempted.');
                const control = page.locator(field.selector);
                if (await control.count() !== 1) return result('manual', 'The form changed while preparing the submission.');
                if (field.type === 'select') await control.selectOption({ value: field.value }, { timeout: 5000 });
                else await control.fill(field.value, { timeout: 5000 });
            }
            const current = await page.evaluate<PublicForm[]>(PUBLIC_FORMS_SCRIPT);
            if (JSON.stringify(current.find(candidate => candidate.selector === form.selector)) !== JSON.stringify(form)) return result('manual', 'The form or its terms changed while it was being filled.');
            const valid = await page.evaluate<boolean>(`(() => { const form = document.querySelector(${JSON.stringify(form.selector)}); return !!form && form.checkValidity() && ${JSON.stringify(values)}.every(field => { const el = document.querySelector(field.selector); return el && el.value === field.value; }); })()`);
            if (!valid) return result('manual', 'The destination did not accept every prepared field.');
            armedAction = new URL(form.action).href;
            clicking = true;
            await page.locator(form.button).click({ timeout: 10000 });
            await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => undefined);
            await page.waitForTimeout(800);
            const after = await page.evaluate<string>('document.body.innerText');
            const confirmation = sent ? submissionConfirmation(before, after) : null;
            return {
                status: confirmation ? 'submitted' : 'uncertain',
                message: confirmation ? 'The destination confirmed receipt. Publication may still require moderation.' : 'The form was activated but receipt could not be confirmed. Check the destination before retrying.',
                url: page.url(), actionUrl: form.action, ...(confirmation ? { confirmation } : {}),
                fields: values.map(({ label, value }) => ({ label, value })),
            };
        });
    } catch {
        return result(sent || clicking ? 'uncertain' : 'manual', sent || clicking ? 'The connection ended during submission. Check the destination before retrying.' : 'The form could not be prepared. Use the manual submission package.');
    }
}
