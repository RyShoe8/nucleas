import { expect, it } from 'vitest';
import { publicFormChanges, type PublicForm } from './publicForm';

const form: PublicForm = {
    selector: '#form', action: 'https://directory.example/save', method: 'post', button: '#save', text: 'Free listing. Characters: 122 / 250', blocked: [],
    fields: [{ selector: '#tagline', label: 'Tagline', name: 'tagline', type: 'text', required: true, options: [], constraints: { maxlength: '250' } }],
    buttons: [{ selector: '#save', action: 'https://directory.example/save', method: 'post', label: 'Free', step: 'submit' }],
};
it.each([
    ['Characters: 122 / 250', 'Characters: 34 / 250'],
    ['Words: 16 / 100', 'Words: 7 / 100'],
    ['122 / 250 chars', '34 / 250 chars'],
    ['216 characters remaining', '200 characters remaining'],
])('ignores the running counter %s while preserving its limit', (before, after) => {
    expect(publicFormChanges({ ...form, text: before }, { ...form, text: after })).toEqual([]);
});
it.each([
    ['Characters: 122 / 250', 'Characters: 34 / 100'],
    ['Free listing. Fee: $0', 'Free listing. Fee: $29'],
    ['Provide at least 100 words.', 'Provide at least 500 words.'],
])('retains substantive text differences: %s', (before, after) => {
    expect(publicFormChanges({ ...form, text: before }, { ...form, text: after }).join(' ')).toContain('instructions changed');
});
it('ignores picker menu state but catches a lost selected chip', () => {
    const selected = { ...form, fields: [{ ...form.fields[0], type: 'combobox', selected: true, selectedLabels: ['Business tools'], options: [{ label: 'Another category', value: 'other' }], picker: { open: true, loading: true, searchable: true } }] };
    const closed = structuredClone(selected);
    closed.fields[0].options = []; closed.fields[0].picker = { open: false, loading: false, searchable: true };
    expect(publicFormChanges(selected, closed)).toEqual([]);
    closed.fields[0].selectedLabels = []; closed.fields[0].selected = false;
    expect(publicFormChanges(selected, closed).join(' ')).toContain('selected choices changed');
});
it('catches newly required controls and changed limits even when all text is unchanged', () => {
    for (const change of [{ required: false }, { constraints: { maxlength: '100' } }]) {
        expect(publicFormChanges(form, { ...form, fields: [{ ...form.fields[0], ...change }] }).join(' ')).toContain('Tagline:');
    }
});
it('compares rendered instructions separately from raw picker announcements', () => {
    const before={...form,text:form.text+' option Sweepstakes, selected.',instructionText:form.text};
    expect(publicFormChanges(before,{...before,text:form.text})).toEqual([]);
    expect(publicFormChanges(before,{...before,instructionText:form.text+' License changed.'}).join(' ')).toContain('instructions changed');
});
