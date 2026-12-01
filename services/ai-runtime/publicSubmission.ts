import { lookup } from 'node:dns/promises';
import { openPage, type Options } from './adminForms';
import { isSafePublicHost, isSafePublicHttpsUrl } from '../../src/lib/ai/tools/ssrf';
import { preparePublicForm, publicSubmissionSchema, submissionConfirmation, type PublicForm, type PublicSubmissionResult } from '../../src/lib/submissions/publicForm';
import { formDecisionSchema, formSources, type FormDecision, type FormObservation } from '../../src/lib/submissions/formAgent';

import { PUBLIC_FORMS_SCRIPT, PAGE_EVIDENCE_SCRIPT } from './publicFormInspection';
export { PUBLIC_FORMS_SCRIPT } from './publicFormInspection';

/** One isolated session, at most six verified steps and one POST per step. No stored account is used. */
export async function submitPublicListing(raw: unknown, options: Pick<Options, 'allowInsecure' | 'executablePath'> & { decide?: (observation: FormObservation) => Promise<FormDecision> } = {}): Promise<PublicSubmissionResult> {
    const input = publicSubmissionSchema.parse(raw);
    if (!options.allowInsecure && (!isSafePublicHttpsUrl(input.url) || !isSafePublicHttpsUrl(input.targetUrl))) throw Error('A public HTTPS destination and company URL are required.');
    let armedAction = '';
    let sent = false;
    let stepSent = false;
    let clicking = false;
    let operating = 'inspect the submission page';
    const steps: NonNullable<PublicSubmissionResult['steps']> = [];
    const filled = new Map<string, string>();
    const deadline = Date.now() + (options.decide ? 240_000 : 90_000);
    let observation: FormObservation | undefined;
    let stop: PublicSubmissionResult['stop'];
    const blockedRequests: string[] = [];
    const resolved = new Map<string, Promise<boolean>>();
    const publicUrl = async (rawUrl: string) => {
        if (options.allowInsecure) return new URL(rawUrl).origin === new URL(input.url).origin;
        if (!isSafePublicHttpsUrl(rawUrl)) return false;
        const host = new URL(rawUrl).hostname;
        if (!resolved.has(host)) resolved.set(host, lookup(host, { all: true }).then(addresses => addresses.length > 0 && addresses.every(address => isSafePublicHost(address.address))).catch(() => false));
        return resolved.get(host)!;
    };
    let currentUrl = input.url;
    const result = (status: PublicSubmissionResult['status'], message: string): PublicSubmissionResult => ({ status, message, url: currentUrl, steps, fields: [...filled].map(([label, value]) => ({ label, value })), ...(stop ? { stop } : {}) });
    const handoff = (message: string, reasons = [message]) => {
        const nextAction = 'Open the stopped page and complete the listed requirements using the prepared entry. Mark it submitted only after the site confirms receipt.';
        stop = { step: observation?.step ?? steps.length + 1, url: currentUrl, title: observation?.title ?? '', reasons: reasons.slice(0,12), nextAction, headings: observation?.headings ?? [], alerts: observation?.alerts ?? [], buttons: observation?.forms.flatMap(form => form.buttons?.map(button => button.label) ?? []).slice(0,12) ?? [] };
        return result(sent ? 'uncertain' : 'manual', `Stopped at step ${stop.step}. ${message}${sent ? ' Earlier steps sent data; check the destination before retrying.' : ''}`);
    };
    try {
        if (!await publicUrl(input.url)) return result('manual', 'The destination could not be verified as a public site.');
        return await openPage({ url: input.url, baseUrl: new URL(input.url).origin, cookies: [] }, {
            ...options,
            requestPolicy: async (url, method) => {
                if (!await publicUrl(url)) return false;
                if (['GET', 'HEAD', 'OPTIONS'].includes(method)) return true;
                if (method !== 'POST' || !armedAction || new URL(url).href !== armedAction || stepSent) { if (clicking && blockedRequests.length < 4) blockedRequests.push(`${method} ${new URL(url).pathname}`); return false; }
                sent = stepSent = true;
                return true;
            },
        }, false, async page => {
          let context: { websiteVerified?: boolean; freeConfirmed?: boolean } = {};
          const visited = new Set<string>();
          let feedback = '';
          for (let turn = 0; turn < (options.decide ? 18 : 6); turn++) {
            if (steps.length >= 6 || Date.now() > deadline - 15_000) return handoff('Reached the step or time limit. Finish the remaining steps manually.');
            currentUrl = page.url();
            const stepUrl = currentUrl;
            if (new URL(currentUrl).origin !== new URL(input.url).origin) return handoff('The flow left the destination site. Finish it manually.');
            const script = steps.length ? PUBLIC_FORMS_SCRIPT.replace('const inFlow = false;', 'const inFlow = true;') : PUBLIC_FORMS_SCRIPT;
            const forms = await page.evaluate<PublicForm[]>(script);
            const evidence = await page.evaluate<Pick<FormObservation,'title'|'headings'|'alerts'|'blockers'>>(PAGE_EVIDENCE_SCRIPT);
            observation = { step: steps.length + 1, url: currentUrl, forms, ...evidence, ...(feedback ? { feedback } : {}) };
            if (evidence.blockers.length) return handoff(evidence.blockers.join(' '), evidence.blockers);
            const candidates = forms.map(form => ({ form, ...preparePublicForm(form, input, context) }));
            const ready = candidates.filter(candidate => !candidate.problems.length);
            let selected = ready[0];
            if (options.decide) {
                const proposed = formDecisionSchema.safeParse(await options.decide(observation));
                if (Date.now() > deadline - 15_000) return handoff('The form-understanding time budget was reached before another browser action.');
                if (!proposed.success) { feedback = 'The model returned an invalid action. Choose an observed control and approved source.'; continue; }
                const decision = proposed.data;
                if (decision.action === 'handoff') return handoff(decision.reason);
                if (decision.action === 'wait') { await page.waitForTimeout(1500); continue; }
                const form = forms[decision.form];
                if (!form) { feedback = 'That form index does not exist.'; continue; }
                const fresh = await page.evaluate<PublicForm[]>(script);
                if (JSON.stringify(fresh[decision.form]) !== JSON.stringify(form)) { feedback = 'The page changed while it was being interpreted. Reassess the current controls.'; continue; }
                if (form.blocked.length) return handoff(form.blocked.join(' '), form.blocked);
                const sources = formSources(input);
                if (decision.action === 'inspect' || decision.action === 'choose') {
                    const field = form.fields[decision.field];
                    if (!field || !['combobox','select'].includes(field.type)) { feedback = 'That control is not a supported dynamic picker or select.'; continue; }
                    if (decision.action === 'inspect') {
                        if (field.type === 'select') { feedback = 'The select options are already in the observation. Choose an option index.'; continue; }
                        const search = decision.search?.trim();
                        if (search && (decision.source === undefined || !sources[decision.source]?.value.toLowerCase().includes(search.toLowerCase()))) { feedback = 'A search must use part of an approved source value.'; continue; }
                        operating = `open the “${field.label || field.name}” picker`;
                        await page.locator(field.selector).click({ timeout: 5000 });
                        if (search) await page.locator(field.selector).fill(search, { timeout: 5000 });
                    } else {
                        const option = field.options[decision.option];
                        if (!option) { feedback = 'That option was not observed in this picker.'; continue; }
                        operating = `select “${option.label}” in “${field.label || field.name}”`;
                        if (field.type === 'select') await page.locator(field.selector).selectOption({ value: option.value }, { timeout: 5000 });
                        else if (option.selector) await page.locator(option.selector).click({ timeout: 5000 });
                        else { feedback = 'The picker has no verified clickable option.'; continue; }
                        filled.set(field.label, [filled.get(field.label), option.label].filter(Boolean).join(', '));
                    }
                    await page.waitForTimeout(800); feedback = ''; continue;
                }
                const button = form.buttons?.[decision.button];
                if (!button) { feedback = 'That button index was not observed.'; continue; }
                const mappedValues: Record<string,string> = {};
                let invalid = false;
                for (const mapping of decision.mappings) {
                    const field = form.fields[mapping.field], source = sources[mapping.source];
                    const option = mapping.option === undefined ? undefined : field?.options[mapping.option];
                    if (!field || !source || mapping.option !== undefined && !option || field.selector in mappedValues) { invalid = true; break; }
                    mappedValues[field.selector] = option?.value ?? source.value;
                }
                if (invalid) { feedback = 'A mapping used a missing or duplicate field, source or option.'; continue; }
                const chosen = { ...form, button: button.selector, action: button.action, method: button.method, step: button.step };
                const prepared = preparePublicForm(chosen, input, { ...context, mappedValues });
                if (prepared.problems.length) { feedback = prepared.problems.join(' '); continue; }
                selected = { form: chosen, ...prepared };
            } else if (ready.length !== 1) {
                const reasons = candidates.flatMap(candidate => candidate.problems);
                const message = ready.length > 1 ? 'More than one matching submission form was found.' : reasons.join(' ').slice(0,1000) || (evidence.alerts.length ? evidence.alerts.join(' ') : `No usable submission form was visible on “${evidence.title || 'the next page'}”.`);
                return handoff(message, reasons.length ? reasons : [message]);
            }
            const { form, values, websiteVerified, freeConfirmed } = selected;
            const fingerprint = JSON.stringify({ url: currentUrl, form });
            if (visited.has(fingerprint)) return handoff('The form returned to an earlier step. No repeated submission was attempted.');
            visited.add(fingerprint);
            const before = await page.evaluate<string>('document.body.innerText');
            for (const field of values) {
                if (Date.now() > deadline - 25_000) return handoff('The step limit or time budget was reached. Finish the remaining fields manually.');
                const control = page.locator(field.selector);
                operating = `fill “${field.label || field.name}”`;
                if (await control.count() !== 1) return handoff('The form changed while preparing the submission.');
                if (field.type === 'select') await control.selectOption({ value: field.value }, { timeout: 5000 });
                else await control.fill(field.value, { timeout: 5000 });
            }
            const current = await page.evaluate<PublicForm[]>(script);
            const original = forms.find(candidate => candidate.selector === form.selector);
            if (JSON.stringify(current.find(candidate => candidate.selector === form.selector)) !== JSON.stringify(original)) return handoff('The form or its terms changed while it was being filled.');
            const validation = await page.evaluate<string[]>(`(() => { const errors=[]; for (const field of ${JSON.stringify(form.fields)}) { const el=document.querySelector(field.selector); if(!el) errors.push(field.label+': control disappeared.'); else if(field.type==='combobox' ? field.required && !field.selected : !el.checkValidity()) errors.push(field.label+': '+(el.validationMessage||'A required selection is missing.')); } for(const field of ${JSON.stringify(values)}) { const el=document.querySelector(field.selector); if(el && el.value!==field.value) errors.push(field.label+': the site changed or truncated the approved value.'); } return errors.slice(0,12); })()`);
            if (validation.length) return handoff(validation.join(' '), validation);
            armedAction = form.method === 'post' ? new URL(form.action).href : '';
            stepSent = false;
            clicking = true;
            blockedRequests.length = 0;
            operating = `activate “${form.buttons?.find(button=>button.selector===form.button)?.label || 'the submission button'}”`;
            await page.locator(form.button).click({ timeout: 10000 });
            await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => undefined);
            await page.waitForTimeout(800);
            armedAction = '';
            const after = await page.evaluate<string>('document.body.innerText');
            currentUrl = page.url();
            for (const field of values) filled.set(field.label, field.value);
            steps.push({ number: steps.length + 1, kind: form.step ?? 'submit', url: currentUrl, fields: values.map(v => v.label) });
            const confirmation = stepSent ? submissionConfirmation(before, after) : null;
            if (confirmation) return { ...result('submitted', 'The destination confirmed receipt. Publication may still require moderation.'), actionUrl: form.action, confirmation };
            if (form.step !== 'continue') {
                const evidence = await page.evaluate<Pick<FormObservation,'title'|'headings'|'alerts'|'blockers'>>(PAGE_EVIDENCE_SCRIPT);
                observation = { step: steps.length, url: currentUrl, forms: [], ...evidence };
                const stopped = handoff(blockedRequests.length ? `The form tried an unsupported write endpoint: ${blockedRequests.join(', ')}.` : evidence.alerts.join(' ') || 'The final form was activated but receipt could not be confirmed. Check the destination before retrying.');
                return { ...stopped, status: 'uncertain' };
            }
            const nextForms = await page.evaluate<PublicForm[]>(PUBLIC_FORMS_SCRIPT.replace('const inFlow = false;', 'const inFlow = true;'));
            const sameForm = JSON.stringify(nextForms.find(f => f.selector === form.selector)) === JSON.stringify(form);
            if (sameForm || before === after && currentUrl === stepUrl) return handoff('The next step did not appear. Check the destination before retrying.');
            context = { websiteVerified, freeConfirmed };
            clicking = false;
          }
          return handoff(steps.length >= 6 ? 'Reached the six-step limit. Finish the remaining steps manually.' : feedback || 'Reached the form-understanding action limit. Finish the remaining steps manually.');
        });
    } catch {
        return { ...handoff(sent || clicking ? `The browser could not finish trying to ${operating}. Check the destination before retrying.` : `The browser could not ${operating}. Use the recorded page and prepared entry.`), status: sent || clicking ? 'uncertain' : 'manual' };
    }
}
