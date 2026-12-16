import { describe, expect, it } from 'vitest';
import { preparePublicForm, submissionConfirmation, type PublicForm, type PublicSubmissionInput } from './publicForm';

const input: PublicSubmissionInput = { url: 'https://directory.org/add', targetUrl: 'https://business.org/', companyName: 'Business', description: 'A factual description.', fields: [] };
const form: PublicForm = { selector: 'form', action: 'https://directory.org/submit', method: 'post', button: 'button', text: 'Submit your website. Free listing.', blocked: [], fields: [
    { label: 'Company name', name: 'company', type: 'text', selector: '#name', required: true, options: [] },
    { label: 'Website', name: 'website', type: 'url', selector: '#url', required: true, options: [] },
    { label: 'Description', name: 'description', type: 'textarea', selector: '#description', required: true, options: [] },
] };

describe('public listing submission checks', () => {
    it('never counts a placeholder or malformed URL as a required answer', () => {
        const extra = { label:'Video', name:'video', selector:'#video', type:'url', required:true, options:[] };
        for (const value of ['Leave blank.', 'Video if available', 'javascript:void(0)']) {
            const result = preparePublicForm({...form,fields:[...form.fields,extra]},input,{mappedValues:{'#video':value}});
            expect(result.problems.join(' ')).toContain('Video:');
            expect(result.values.some(v => v.selector === '#video')).toBe(false);
        }
    });
    it('skips ambiguous optional answers and unmatched optional choices but blocks required ones', () => {
        const fields = [
            { label: 'Region', name: 'region', selector: '#region', type: 'select', required: false, options: [{ label: 'East', value: 'E' }] },
            { label: 'Tagline', name: 'tagline', selector: '#tagline', type: 'text', required: false, options: [] },
        ];
        const prepared = { ...input, fields: [{label:'Region',value:'West'}, {label:'Tagline',value:'A'}, {label:'Tagline',value:'B'}] };
        const check = (required: boolean) => preparePublicForm({ ...form, fields: [...form.fields, ...fields.map(field => ({ ...field, required }))] }, prepared);
        expect(check(false)).toEqual(preparePublicForm(form, prepared));
        expect(check(true).problems).toEqual(['Region: no unique matching option.', 'Tagline: more than one prepared value.']);
    });
    it('accepts a prepared image for a native upload but does not guess files or enable reactive upload RPCs',()=>{
        const field={label:'Logo',name:'logo',selector:'#logo',type:'file',required:true,options:[]};
        const upload={...form,fields:[...form.fields,field]};
        const prepared={...input,fields:[{label:'Logo',value:'https://assets.example/company.png'}]};
        expect(preparePublicForm(upload,prepared).problems).toEqual([]);
        expect(preparePublicForm(upload,prepared).values).toContainEqual(expect.objectContaining({type:'file',value:prepared.fields[0].value}));
        expect(preparePublicForm({...upload,transport:{kind:'livewire',componentId:'one',method:'save'}},prepared).problems.join(' ')).toContain('reactive upload');
        expect(preparePublicForm(upload,input).problems.join(' ')).toContain('no prepared public image URL');
    });
    it('fills optional brand and screenshot slots from their respective prepared assets',()=>{
        const logo='https://assets.example/brand.png', screenshot='https://assets.example/game.jpg';
        const fields=['Product logo (optional)','Product screenshot','Cover image'].map((label,i)=>({label,name:'asset'+i,selector:'#asset'+i,type:'file',required:false,options:[]}));
        const prepared=preparePublicForm({...form,fields:[...form.fields,...fields]},{
            ...input,fields:[{label:'Logo',value:logo},{label:'Screenshot',value:screenshot}]
        },{mappedValues:{'#asset1':logo,'#asset2':logo}});
        expect(prepared.values.filter(field=>field.type==='file').map(field=>field.value)).toEqual([logo,screenshot]);
    });
    it('keeps what a person typed after a takeover, such as a math check, and does not ask for it again', () => {
        const challenge = { ...form, fields: [...form.fields.map(field => field.name === 'website' ? { ...field, filled: true } : field), { label: 'Quick Check: What is 2+3?', name: 'quick_check', type: 'text', selector: '#check', required: true, options: [], filled: true }, { label: 'Stage', name: 'stage', type: 'radio', selector: '#stage', required: true, options: [], checked: true }] };
        expect(preparePublicForm(challenge, input).problems.join(' ')).toContain('Quick Check');
        const kept = preparePublicForm(challenge, input, { keepHumanValues: true });
        expect(kept.problems).toEqual([]);
        expect(kept.values.map(field => field.selector)).toEqual(['#name', '#description']);
    });
    it('treats a radio group as answered once one button is checked and leaves optional groups alone', () => {
        const radio = (value: string, extra: object = {}) => ({ label: value, name: 'stage', type: 'radio', selector: `#${value}`, required: true, options: [], question: 'Which describes you?', ...extra });
        expect(preparePublicForm({ ...form, fields: [...form.fields, radio('idea'), radio('business')] }, input).problems).toEqual(['Which describes you?: choose an answer.']);
        expect(preparePublicForm({ ...form, fields: [...form.fields, radio('idea'), radio('business', { checked: true })] }, input).problems).toEqual([]);
        expect(preparePublicForm({ ...form, fields: [...form.fields, radio('idea', { required: false }), radio('business', { required: false })] }, input).problems).toEqual([]);
    });
    it('uses the saved job email even when research or the model supplied a different contact', () => {
        const prepared = preparePublicForm({ ...form, fields: [...form.fields, { label: 'Contact', name: 'email', selector: '#email', type: 'email', required: true, options: [] }] }, {
            ...input, contactEmail: 'listings@business.org', fields: [{ label: 'Contact', value: 'old@business.org' }, { label: 'Contact', value: 'invented@business.org' }],
        }, { mappedValues: { '#email': 'model@business.org' } });
        expect(prepared.problems).toEqual([]);
        expect(prepared.values).toContainEqual(expect.objectContaining({ selector: '#email', value: 'listings@business.org' }));
    });
    it('allows a same-site GET continuation, carries verified website/free terms, and rechecks later payment fields', () => {
        expect(preparePublicForm({ ...form, method: 'get', step: 'continue', text: 'Submit your website. Next' }, input).problems).toEqual([]);
        expect(preparePublicForm({ ...form, fields: [], text: 'Review listing.' }, input, { websiteVerified: true, freeConfirmed: true }).problems).toEqual([]);
        expect(preparePublicForm({ ...form, fields: [], text: 'Payment required: $29' }, input, { websiteVerified: true, freeConfirmed: true }).problems.join(' ')).toContain('payment step');
        expect(preparePublicForm({ ...form, step: 'continue', method: 'get', action: 'https://other.org/next' }, input).problems.join(' ')).toContain('directly');
    });
    it('fills only known business details and maps exact choice labels', () => {
        const prepared = preparePublicForm({ ...form, fields: [...form.fields, { label: 'Category', name: 'category', type: 'select', selector: '#category', required: true, options: [{ label: 'Business tools', value: 'tools' }] }] }, { ...input, fields: [{ label: 'Category', value: 'Business tools' }] });
        expect(prepared.problems).toEqual([]);
        expect(prepared.values.map(field => field.value)).toEqual(['Business', input.targetUrl, input.description, 'tools']);
    });
    it('does not guess a person, contact email or a choice', () => {
        const fields = [...form.fields, { label: 'Your name', name: 'name', selector: '#person', type: 'text', required: true, options: [] }, { label: 'Contact', name: 'email', selector: '#email', type: 'email', required: true, options: [] }];
        expect(preparePublicForm({ ...form, fields }, input).problems).toHaveLength(2);
    });
    it('hands consent, files, passwords, CAPTCHA and payments back to a person', () => {
        for (const type of ['password', 'checkbox', 'file']) expect(preparePublicForm({ ...form, fields: [...form.fields, { label: type, name: type, selector: '#control', type, required: true, options: [] }] }, input).problems.join(' ')).toContain('requires a person');
        expect(preparePublicForm({ ...form, blocked: ['CAPTCHA'] }, input).problems).toContain('CAPTCHA');
        expect(preparePublicForm({ ...form, text: 'Free listing trial. Payment required: $29' }, input).problems.join(' ')).toContain('payment step');
        expect(preparePublicForm({ ...form, action: 'https://directory.org/checkout' }, input).problems.join(' ')).toContain('purchase');
    });
    it('rejects cross-site destinations, GET forms, ambiguous options and no link field', () => {
        expect(preparePublicForm({ ...form, action: 'https://other.org/add' }, input).problems).not.toHaveLength(0);
        expect(preparePublicForm({ ...form, method: 'get' }, input).problems).not.toHaveLength(0);
        expect(preparePublicForm({ ...form, fields: form.fields.filter(field => field.type !== 'url') }, input).problems).toContain('The form has no verified company website field.');
    });
    it('requires a new confirmation; a click or old success text is not proof', () => {
        expect(submissionConfirmation('', 'Your listing was saved as a draft. Select competitors next.')).toBeNull();
        expect(submissionConfirmation('', 'When your listing is submitted, we will send email.')).toBeNull();
        expect(submissionConfirmation('', 'Your listing was not submitted.')).toBeNull();
        expect(submissionConfirmation('Add your listing', 'Your listing has been submitted for review.')).toBe('Your listing has been submitted (pending approval)');
        expect(submissionConfirmation('', 'Listing submitted successfully. Your listing will be visible once approved.')).toBe('Listing submitted (pending approval)');
        expect(submissionConfirmation('Submission received', 'Submission received')).toBeNull();
        expect(submissionConfirmation('Suggest a Site to Curlie', 'Suggestion Received\nYour site suggestion has been received.\nAn editor will review your suggestion.')).toBe('Suggestion Received');
        expect(submissionConfirmation('', 'Your suggestion was not received.')).toBeNull();
        expect(submissionConfirmation('', 'Something went wrong. Please try again.')).toBeNull();
    });
});
