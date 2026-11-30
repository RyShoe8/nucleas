import { lookup } from 'node:dns/promises';
import { openPage, type Options } from './adminForms';
import { isSafePublicHost, isSafePublicHttpsUrl } from '../../src/lib/ai/tools/ssrf';
import { preparePublicForm, publicSubmissionSchema, submissionConfirmation, type PublicForm, type PublicSubmissionResult } from '../../src/lib/submissions/publicForm';

/** Actual controls only. Selectors are created here, never accepted from model output. */
export const PUBLIC_FORMS_SCRIPT = String.raw`(() => {
    const inFlow = false;
    const visible = el => !!el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden';
    const clean = text => String(text || '').replace(/\s+/g, ' ').trim();
    const heading = clean([...document.querySelectorAll('h1,h2')].map(el => el.textContent).join(' '));
    const captcha = !!document.querySelector('[name*="captcha"], [class*="captcha"], iframe[src*="captcha"], [class*="turnstile"], [name="cf-turnstile-response"]');
    return [...document.forms].flatMap((form, index) => {
        const formText = clean(form.innerText).slice(0, 20000);
        const text = heading + ' ' + formText;
        const purpose = clean([form.id, form.name, form.getAttribute('aria-label'), formText].join(' '));
        if (form.closest('footer, nav, aside, [role="search"]') || /\b(?:newsletter|mailing list|site search)\b/i.test(purpose)) return [];
        if (!visible(form) || !inFlow && !/\b(?:add|submit|suggest|create)\b.{0,50}\b(?:site|website|listing|resource|business|product)\b|\bdirectory\s+(?:listing|submission)\b/i.test(text)) return [];
        form.setAttribute('data-nucleas-public-form', String(index));
        // A client-side wizard can retain hidden controls from earlier steps.
        form.querySelectorAll('[data-nucleas-public-field]').forEach(el => el.removeAttribute('data-nucleas-public-field'));
        form.querySelectorAll('[data-nucleas-public-submit]').forEach(el => el.removeAttribute('data-nucleas-public-submit'));
        const root = '[data-nucleas-public-form="' + index + '"]';
        const controls = [...form.elements].filter(el => /^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName) && !el.disabled && !['hidden','submit','button','reset','image'].includes(el.type) && (visible(el) || [...(el.labels || [])].some(visible)));
        const fields = controls.map((el, n) => {
            el.setAttribute('data-nucleas-public-field', String(n));
            const label = clean([...(el.labels || [])].map(l => l.textContent).join(' ') || el.getAttribute('aria-label') || el.name).slice(0, 200);
            return { label, name: el.name, type: el.tagName === 'SELECT' ? 'select' : el.tagName === 'TEXTAREA' ? 'textarea' : (el.type || 'text'), required: el.required,
                selector: root + ' [data-nucleas-public-field="' + n + '"]', options: el.tagName === 'SELECT' ? [...el.options].filter(o => !o.disabled).map(o => ({ value: o.value, label: clean(o.text) })) : [] };
        });
        const buttonText = el => clean(el.innerText || el.value || el.getAttribute('aria-label'));
        const forward = /^(?:next(?: step)?|continue(?: to (?:details|review|preview|next step))?|review(?: listing|submission)?|preview(?: listing|submission)?)\s*[→>»]*$/i;
        const buttons = [...form.elements].filter(el => !el.disabled && visible(el) && ((el.type === 'submit' && !/^(?:back|previous|cancel|save draft)$/i.test(buttonText(el))) || el.tagName === 'BUTTON' && forward.test(buttonText(el))));
        const button = buttons.length === 1 ? buttons[0] : null;
        if (button) button.setAttribute('data-nucleas-public-submit', 'true');
        const blocked = [];
        if (fields.length > 40) blocked.push('This form has too many controls for one supported submission.');
        if ([...form.elements].some(el => el.type === 'hidden' && /price|amount|payment|plan/i.test(el.name) && el.value && !/^(?:0(?:\.0+)?|free|basic)$/i.test(el.value))) blocked.push('The form contains a paid or unidentified plan selection.');
        if (captcha) blocked.push('This page has a CAPTCHA or bot challenge.');
        if (controls.some(el => el.type === 'password')) blocked.push('This page requires a login or account creation.');
        if (button && (button.formAction !== form.action || button.formMethod !== form.method) && (button.hasAttribute('formaction') || button.hasAttribute('formmethod'))) blocked.push('The submit button overrides the form destination.');
        return [{ selector: root, action: form.action, method: form.method.toLowerCase(), step: button && forward.test(buttonText(button)) ? 'continue' : 'submit', button: button ? root + ' [data-nucleas-public-submit="true"]' : '', text, fields, blocked }];
    }).slice(0, 10);
})()`;

/** One isolated session, at most six verified steps and one POST per step. No stored account is used. */
export async function submitPublicListing(raw: unknown, options: Pick<Options, 'allowInsecure' | 'executablePath'> = {}): Promise<PublicSubmissionResult> {
    const input = publicSubmissionSchema.parse(raw);
    if (!options.allowInsecure && (!isSafePublicHttpsUrl(input.url) || !isSafePublicHttpsUrl(input.targetUrl))) throw Error('A public HTTPS destination and company URL are required.');
    let armedAction = '';
    let sent = false;
    let stepSent = false;
    let clicking = false;
    const steps: NonNullable<PublicSubmissionResult['steps']> = [];
    const filled = new Map<string, string>();
    const deadline = Date.now() + 90_000;
    const resolved = new Map<string, Promise<boolean>>();
    const publicUrl = async (rawUrl: string) => {
        if (options.allowInsecure) return new URL(rawUrl).origin === new URL(input.url).origin;
        if (!isSafePublicHttpsUrl(rawUrl)) return false;
        const host = new URL(rawUrl).hostname;
        if (!resolved.has(host)) resolved.set(host, lookup(host, { all: true }).then(addresses => addresses.length > 0 && addresses.every(address => isSafePublicHost(address.address))).catch(() => false));
        return resolved.get(host)!;
    };
    let currentUrl = input.url;
    const result = (status: PublicSubmissionResult['status'], message: string): PublicSubmissionResult => ({ status, message, url: currentUrl, steps, fields: [...filled].map(([label, value]) => ({ label, value })) });
    const handoff = (message: string) => result(sent ? 'uncertain' : 'manual', `${steps.length ? `Completed ${steps.length} step${steps.length === 1 ? '' : 's'}. ` : ''}${message}${sent ? ' Earlier steps sent data; check the destination before retrying.' : ''}`);
    try {
        if (!await publicUrl(input.url)) return result('manual', 'The destination could not be verified as a public site.');
        return await openPage({ url: input.url, baseUrl: new URL(input.url).origin, cookies: [] }, {
            ...options,
            requestPolicy: async (url, method) => {
                if (!await publicUrl(url)) return false;
                if (['GET', 'HEAD', 'OPTIONS'].includes(method)) return true;
                if (method !== 'POST' || !armedAction || new URL(url).href !== armedAction || stepSent) return false;
                sent = stepSent = true;
                return true;
            },
        }, false, async page => {
          let context: { websiteVerified?: boolean; freeConfirmed?: boolean } = {};
          const visited = new Set<string>();
          for (let number = 1; number <= 6; number++) {
            currentUrl = page.url();
            const stepUrl = currentUrl;
            if (new URL(currentUrl).origin !== new URL(input.url).origin) return handoff('The flow left the destination site. Finish it manually.');
            const script = steps.length ? PUBLIC_FORMS_SCRIPT.replace('const inFlow = false;', 'const inFlow = true;') : PUBLIC_FORMS_SCRIPT;
            const forms = await page.evaluate<PublicForm[]>(script);
            const candidates = forms.map(form => ({ form, ...preparePublicForm(form, input, context) }));
            const ready = candidates.filter(candidate => !candidate.problems.length);
            if (ready.length !== 1) return handoff(ready.length > 1 ? 'More than one matching submission form was found.' : candidates[0]?.problems.join(' ').slice(0, 1000) || 'This step needs a person (for example, sign-in or an unsupported control). Use the prepared entry.');
            const { form, values, websiteVerified, freeConfirmed } = ready[0];
            const fingerprint = JSON.stringify({ url: currentUrl, form });
            if (visited.has(fingerprint)) return handoff('The form returned to an earlier step. No repeated submission was attempted.');
            visited.add(fingerprint);
            const before = await page.evaluate<string>('document.body.innerText');
            for (const field of values) {
                if (Date.now() > deadline - 25_000) return handoff('The step limit or time budget was reached. Finish the remaining fields manually.');
                const control = page.locator(field.selector);
                if (await control.count() !== 1) return handoff('The form changed while preparing the submission.');
                if (field.type === 'select') await control.selectOption({ value: field.value }, { timeout: 5000 });
                else await control.fill(field.value, { timeout: 5000 });
            }
            const current = await page.evaluate<PublicForm[]>(script);
            if (JSON.stringify(current.find(candidate => candidate.selector === form.selector)) !== JSON.stringify(form)) return handoff('The form or its terms changed while it was being filled.');
            const valid = await page.evaluate<boolean>(`(() => { const form = document.querySelector(${JSON.stringify(form.selector)}); return !!form && ${JSON.stringify(form.fields)}.every(field => { const el = document.querySelector(field.selector); return el && el.checkValidity(); }) && ${JSON.stringify(values)}.every(field => { const el = document.querySelector(field.selector); return el && el.value === field.value; }); })()`);
            if (!valid) return handoff('The destination did not accept every prepared field.');
            armedAction = form.method === 'post' ? new URL(form.action).href : '';
            stepSent = false;
            clicking = true;
            await page.locator(form.button).click({ timeout: 10000 });
            await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => undefined);
            await page.waitForTimeout(800);
            armedAction = '';
            const after = await page.evaluate<string>('document.body.innerText');
            currentUrl = page.url();
            for (const field of values) filled.set(field.label, field.value);
            steps.push({ number, kind: form.step ?? 'submit', url: currentUrl, fields: values.map(v => v.label) });
            const confirmation = stepSent ? submissionConfirmation(before, after) : null;
            if (confirmation) return { ...result('submitted', 'The destination confirmed receipt. Publication may still require moderation.'), actionUrl: form.action, confirmation };
            if (form.step !== 'continue') return result('uncertain', 'The final form was activated but receipt could not be confirmed. Check the destination before retrying.');
            const nextForms = await page.evaluate<PublicForm[]>(PUBLIC_FORMS_SCRIPT.replace('const inFlow = false;', 'const inFlow = true;'));
            const sameForm = JSON.stringify(nextForms.find(f => f.selector === form.selector)) === JSON.stringify(form);
            if (sameForm || before === after && currentUrl === stepUrl) return handoff('The next step did not appear. Check the destination before retrying.');
            context = { websiteVerified, freeConfirmed };
            clicking = false;
          }
          return handoff('Reached the six-step limit. Finish the remaining steps manually.');
        });
    } catch {
        return result(sent || clicking ? 'uncertain' : 'manual', sent || clicking ? 'The connection ended during a submission step. Check the destination before retrying.' : 'The form could not be prepared. Use the manual submission package.');
    }
}
