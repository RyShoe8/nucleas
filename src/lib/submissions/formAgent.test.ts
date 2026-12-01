import { expect, it } from 'vitest';
import { validateFormDecision, type FormObservation } from './formAgent';
const input={url:'https://example.org/form',targetUrl:'https://company.org',companyName:'Company',description:'Casino reviews',fields:[]};
const observation:FormObservation={step:1,url:input.url,title:'Form',headings:[],alerts:[],blockers:[],forms:[{selector:'form',action:input.url,method:'post',button:'button',text:'Free listing',blocked:[],fields:[{label:'Categories',name:'categories',type:'combobox',required:true,selector:'input',options:[{label:'Reviews',value:'reviews'},{label:'Add new "Casino"',value:'new'}]}],buttons:[{label:'Free',selector:'button',action:input.url,method:'post',step:'submit'}]}]};
it('rejects a valid JSON decision that refers to an unobserved option, source or field',()=>{
    expect(validateFormDecision({action:'choose',form:0,field:0,option:2,reason:'Pick'},observation,input)).toContain('option 2 was not shown');
    expect(validateFormDecision({action:'choose',form:0,field:1,option:0,reason:'Pick'},observation,input)).toContain('field index');
    expect(validateFormDecision({action:'inspect',form:0,field:0,source:2,search:'invented',reason:'Search'},observation,input)).toContain('approved source');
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
