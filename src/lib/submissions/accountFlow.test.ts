import { expect, it } from 'vitest';
import { prepareAccountForm, safeAccountLink, accountFormMode } from './accountFlow';
import type { PublicForm } from './publicForm';
const input={url:'https://directory.example/submit',targetUrl:'https://company.example/',companyName:'Company',description:'Approved copy',fields:[],contactEmail:'listing@company.example',accountAccess:true};
const credentials={email:input.contactEmail,password:'N9!SyntheticAccountPasswordOnly12345'};
const form:PublicForm={selector:'form',action:'https://directory.example/register',method:'post',button:'submit',text:'Create account',blocked:['This page requires a login or account creation.'],fields:[
    {label:'Email',name:'email',type:'email',required:true,selector:'email',options:[]},
    {label:'Password',name:'password',type:'password',required:true,selector:'password',options:[]},
    {label:'Confirm password',name:'confirm_password',type:'password',required:true,selector:'confirm',options:[]},
],buttons:[{label:'Create account',selector:'submit',action:'https://directory.example/register',method:'post',step:'submit'}]};
it('recognizes a combined account/listing review wizard without assuming ordinary Continue creates an account',()=>{
 const combined={...form,text:'This creates your account. Free listing.',buttons:[{...form.buttons![0],label:'Continue to Review',step:'continue' as const}]};
 expect(accountFormMode(combined)).toBe('register');
 expect(accountFormMode({...combined,text:'Review your listing'})).toBeNull();
});
it('fills the job email and the same managed password into both password fields',()=>{
    const prepared=prepareAccountForm(form,input,'register',credentials);
    expect(prepared.problems).toEqual([]);
    expect(prepared.values.map(v=>v.value)).toEqual([input.contactEmail,credentials.password,credentials.password]);
});
it('keeps identity, destination, payment, challenge and consent checks for account creation',()=>{
    expect(prepareAccountForm(form,{...input,accountAccess:false},'register',credentials).problems.join(' ')).toContain('connected submission email');
    expect(prepareAccountForm(form,input,'register',{...credentials,email:'wrong@company.example'}).problems).not.toEqual([]);
    for(const change of [
        {action:'https://evil.example/register'}, {method:'get'}, {text:'Payment required: $29'},
        {blocked:['CAPTCHA']}, {fields:[...form.fields,{label:'Terms',name:'terms',type:'checkbox',required:true,selector:'terms',options:[]}]},
    ]) expect(prepareAccountForm({...form,...change},input,'register',credentials).problems).not.toEqual([]);
    expect(safeAccountLink('https://directory.example/reset-password','https://directory.example')).toBe(false);
});
