import { describe, expect, it } from 'vitest';
import { continuationFormIndexes, publicFormStepKey, type PublicForm } from './publicForm';
import { validateFormDecision, type FormObservation } from './formAgent';

const form: PublicForm = { selector: 'form', action: 'https://directory.example/create', method: 'post', button: 'send', text: 'Free listing', fields: [
    { label: 'Website', name: 'website', type: 'url', required: true, selector: 'url', options: [] },
], buttons: [{ label: 'Free', selector: 'send', action: 'https://directory.example/create', method: 'post', step: 'submit' }], blocked: [] };
const next: PublicForm = { ...form, action: 'https://directory.example/competitors', fields: [{ label: 'Competitor', name: 'competitor', type: 'combobox', required: true, selector: 'picker', options: [] }] };
const input = { url: 'https://directory.example/submit', targetUrl: 'https://company.example/', companyName: 'Company', description: 'Approved', fields: [] };

describe('submission continuation review', () => {
    it('allows only changed same-site forms and does not mistake picker churn for a new step', () => {
        expect(continuationFormIndexes([form], [form, next], input.url)).toEqual([1]);
        const churn = { ...next, selector: 'new-dom', fields: next.fields.map(f => ({ ...f, selector: 'new-picker', selected: true, selectedLabels: ['Peer'], options: [{ label: 'Peer', value: '1' }] })) };
        expect(publicFormStepKey(churn)).toBe(publicFormStepKey(next));
        expect(continuationFormIndexes([next], [churn], input.url)).toEqual([]);
        expect(continuationFormIndexes([form], [
            { ...next, action: 'https://other.example/register' },
            { ...next, blocked: ['CAPTCHA'] },
            { ...next, fields: [{ ...next.fields[0], type: 'password' }] },
        ], input.url)).toEqual([]);
    });
    it('requires a review without allowing field actions or reviewing an unrelated form', () => {
        const observation: FormObservation = { step: 2, url: input.url, title: 'Select competitors', headings: [], alerts: [], blockers: [], forms: [form, next], continuation: { afterStep: 1, button: 'Free', candidateForms: [1] } };
        expect(validateFormDecision({ action: 'continue_flow', form: 1, reason: 'Next listing step' }, observation, input)).toBeNull();
        expect(validateFormDecision({ action: 'continue_flow', form: 0, reason: 'Resend' }, observation, input)).toContain('observed new');
        expect(validateFormDecision({ action: 'inspect', form: 1, field: 0, reason: 'Skip review' }, observation, input)).toContain('First review');
        expect(validateFormDecision({ action: 'continue_flow', form: 1, reason: 'Unprompted' }, { ...observation, continuation: undefined }, input)).toContain('no new submission');
    });
});
