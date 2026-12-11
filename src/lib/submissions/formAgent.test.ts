import { describe, expect, it } from 'vitest';
import { validateFormDecision, type FormObservation } from './formAgent';
const input={url:'https://example.org/form',targetUrl:'https://company.org',companyName:'Company',description:'Casino reviews',fields:[]};
const observation:FormObservation={step:1,url:input.url,title:'Form',headings:[],alerts:[],blockers:[],forms:[{selector:'form',action:input.url,method:'post',button:'button',text:'Free listing',blocked:[],fields:[{label:'Categories',name:'categories',type:'combobox',required:true,selector:'input',options:[{label:'Reviews',value:'reviews'},{label:'Add new "Casino"',value:'new'}]}],buttons:[{label:'Free',selector:'button',action:input.url,method:'post',step:'submit'}]}]};
it('rejects a valid JSON decision that refers to an unobserved option, source or field',()=>{
    expect(validateFormDecision({action:'choose',form:0,field:0,option:2,reason:'Pick'},observation,input)).toContain('option 2 was not shown');
    expect(validateFormDecision({action:'choose',form:0,field:1,option:0,reason:'Pick'},observation,input)).toContain('field index');
    // A plain category word is a lookup, not listing data; links, emails and long text are still refused.
    expect(validateFormDecision({action:'inspect',form:0,field:0,source:2,search:'entertainment',reason:'Search'},observation,input)).toBeNull();
    expect(validateFormDecision({action:'inspect',form:0,field:0,search:'https://evil.example',reason:'Search'},observation,input)).toContain('approved source');
    expect(validateFormDecision({action:'inspect',form:0,field:0,search:'a very long invented sentence that is not a category word',reason:'Search'},observation,input)).toContain('approved source');
});
it('requires opening an empty picker instead of choosing a guessed option',()=>{
    const empty=structuredClone(observation);empty.forms[0].fields[0].options=[];
    expect(validateFormDecision({action:'choose',form:0,field:0,option:0,reason:'Pick'},empty,input)).toContain('Inspect/search');
    expect(validateFormDecision({action:'inspect',form:0,field:0,source:2,search:'Casino',reason:'Search'},empty,input)).toBeNull();
});
it('does not allow a picker suggestion to create an unapproved directory record',()=>{
    expect(validateFormDecision({action:'choose',form:0,field:0,option:1,reason:'Pick'},observation,input)).toContain('creating a new');
    expect(validateFormDecision({action:'choose',form:0,field:0,option:0,reason:'Pick'},observation,input)).toBeNull();
});

describe('radio answers', () => {
    it('lets the bot answer ordinary questions but keeps paid upgrades and consent with a person', async () => {
        const { radioChoiceProblem } = await import('./formAgent');
        expect(radioChoiceProblem({ label: '$5,000+', question: 'How much are you planning to spend on marketing over the next 90 days?' })).toBeNull();
        expect(radioChoiceProblem({ label: 'Existing business', question: 'Which of these would best describe your submission?' })).toBeNull();
        expect(radioChoiceProblem({ label: 'Fast-track review ($99)', question: 'Review type' })).toMatch(/paid/);
        expect(radioChoiceProblem({ label: '$99 listing', question: 'Choose a listing plan' })).toMatch(/paid/);
        expect(radioChoiceProblem({ label: 'Yes', question: 'Subscribe to our newsletter?' })).toMatch(/consent/);
    });
});
it('lets the bot write short answers from approved facts, but never human checks, new links or new figures', async () => {
    const { composedTextProblem } = await import('./formAgent');
    const input = { url: 'https://dir.example/submit', targetUrl: 'https://business.org/', companyName: 'Business', description: 'Strategy guides since 2019.', fields: [] };
    const field = (label: string, maxlength?: string) => ({ label, name: '', type: 'text', required: true, selector: 'x', options: [], ...(maxlength ? { constraints: { maxlength } } : {}) });
    expect(composedTextProblem('Strategy guides for players since 2019', field('Headline (5-8 words)'), input)).toBeNull();
    expect(composedTextProblem('5', field('What is 2+3?'), input)).toContain('human check');
    expect(composedTextProblem('Visit https://other.example', field('Tagline'), input)).toContain('link');
    expect(composedTextProblem('Trusted by 50,000 players', field('Tagline'), input)).toContain('figures');
    expect(composedTextProblem('A long answer', field('Tagline', '5'), input)).toContain('limit');
});
