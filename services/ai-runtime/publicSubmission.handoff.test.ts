import {expect,it,vi} from 'vitest';
const mocks=vi.hoisted(()=>({openPage:vi.fn()}));
vi.mock('./adminForms',()=>({openPage:mocks.openPage}));
import {submitPublicListing,prefillHumanFields,type FormPage} from './publicSubmission';
import type {PublicForm} from '../../src/lib/submissions/publicForm';
import {PAGE_EVIDENCE_SCRIPT,ACCOUNT_EVIDENCE_SCRIPT} from './publicFormInspection';
import {RECEIPT_INSPECTION_SCRIPT} from '../../src/lib/submissions/receiptInspection';
it('fills approved plain fields before a challenge without overwriting human input or touching passwords',async()=>{
 const values:Record<string,string>={name:'Human correction',email:'',website:'',password:''};
 const page={locator:(selector:string)=>({count:async()=>1,inputValue:async()=>values[selector],fill:async(value:string)=>{values[selector]=value;}})} as unknown as FormPage;
 const form:PublicForm={selector:'form',action:'https://directory.example/submit',method:'post',button:'submit',text:'Free listing',blocked:['This page has a CAPTCHA or bot challenge.'],fields:Object.keys(values).map(name=>({name,label:name,type:name==='password'?'password':name==='email'?'email':name==='website'?'url':'text',required:true,selector:name,options:[]}))};
 const input={url:form.action,targetUrl:'https://company.example/',companyName:'Company',description:'Approved copy',contactEmail:'team@company.example',fields:[{label:'name',value:'Prepared name'}]};
 expect(await prefillHumanFields(page,[form],input)).toMatchObject({filled:['email','website'],preserved:['name'],remaining:[{label:'password',reason:'Needs your input'}]});
 expect(values).toEqual({name:'Human correction',email:'team@company.example',website:input.targetUrl,password:''});
 expect((await prefillHumanFields(page,[form,form],input)).detail).toContain('Several forms');
});
it('selects the listing among several forms, verifies a choice and continues after an unreadable control',async()=>{
 const state:Record<string,string>={site:'',category:'',email:''};
 const page={locator:(selector:string)=>({count:async()=>1,inputValue:async()=>state[selector],fill:async(value:string)=>{if(selector==='site')throw Error();state[selector]=value;},selectOption:async({value}:{value:string})=>{state[selector]=value;}})} as unknown as FormPage;
 const field=(name:string,type:string,selector=name)=>({name,label:name,type,selector,required:true,options:[]});
 const form:PublicForm={selector:'form',action:'https://directory.example/add',method:'post',button:'submit',text:'Free listing',blocked:[],fields:[field('website','url','site'),{...field('category','select'),options:[{label:'Gaming',value:'games'}]},field('email','email')]};
 const unrelated={...form,fields:[field('search','text')]};
 const report=await prefillHumanFields(page,[unrelated,form],{url:form.action,targetUrl:'https://company.example/',companyName:'Company',description:'Context',contactEmail:'team@company.example',fields:[{label:'category',value:'Gaming'}]});
 expect(report.filled).toEqual(['category','email']);
 expect(report.remaining).toEqual([{label:'website',reason:'Entry could not be verified'}]);
 expect(state.category).toBe('games');
});
it.each([true,false])('checks existing listings after a human write and retains unresolved sessions (confirmed=%s)',async confirmed=>{
    const origin='https://directory.example';let path='/submit',humanCalls=0,requests=0;
    let policy:(url:string,method:string)=>Promise<boolean>;
    const snapshot=()=>({url:origin+path,title:'My account',headings:[],alerts:[],blockers:humanCalls?[]:['The page is showing a CAPTCHA or security challenge.'],forms:[],text:'My account',busy:false});
    const page={url:()=>origin+path,on:vi.fn(),waitForTimeout:vi.fn(),
        evaluate:vi.fn(async(script:string)=>{
            if(script===PAGE_EVIDENCE_SCRIPT)return snapshot();
            if(script===ACCOUNT_EVIDENCE_SCRIPT)return {links:[],signedIn:true};
            if(script===RECEIPT_INSPECTION_SCRIPT)return {links:path==='/account'?[{label:'My listings',url:origin+'/account/listings'}]:[],entries:path==='/account/listings'&&confirmed?[{label:'Our Company',url:origin+'/community/ours',text:'Our Company — Pending review'}]:[]};
            if(script.includes('const busy'))return snapshot();
            return [];
        }),
        goto:vi.fn(async(url:string)=>{expect(await policy(url,'GET')).toBe(true);path=new URL(url).pathname;}),
    };
    mocks.openPage.mockImplementation(async(_input,options,_write,callback)=>{policy=options.requestPolicy;return callback(page,origin,null);});
    const result=await submitPublicListing({url:origin+'/submit',targetUrl:'https://company.example/',companyName:'Our Company',description:'Approved description',fields:[]},{
        allowInsecure:true,
        decide:async observation=>{
            expect(observation.receiptCheck).toBeDefined();
            expect(await policy(origin+'/submit','POST')).toBe(false);
            if(observation.receiptCheck?.links.length)return {action:'inspect_receipt',link:0,reason:'Check existing listings'};
            return {action:'handoff',reason:'No listing receipt found; inspect this account'};
        },
        humanHandoff:async(_page,receipt)=>{
            humanCalls++;
            if(humanCalls>1){expect(receipt.stop?.reasons.join(' ')).not.toContain('CAPTCHA');return false;}
            expect(await policy(origin+'/account/register-api','POST')).toBe(true);requests++;path='/account';return true;
        },
    });
    expect(requests).toBe(1);
    expect(page.goto).toHaveBeenCalledTimes(1);
    if(confirmed)expect(result).toMatchObject({status:'submitted',progress:'awaiting_moderation',confirmation:'Our Company: Pending review'});
    else {expect(result.status).toBe('uncertain');expect(humanCalls).toBe(2);}
});
it('recognizes a registration form reached during handoff and returns to the listing without treating registration as a listing send',async()=>{
    const origin='https://directory.example';let path='/submit',humanCalls=0,registered=false;
    let policy:(url:string,method:string)=>Promise<boolean>;
    const registration={selector:'#register',action:origin+'/register',method:'post',button:'#join',text:'Create account',blocked:[],fields:[{name:'email',label:'Email',type:'email',selector:'#email',required:true,options:[]},{name:'password',label:'Password',type:'password',selector:'#password',required:true,options:[]}],buttons:[{label:'Create account',selector:'#join',action:origin+'/register',method:'post',step:'submit'}]};
    const snapshot=()=>({url:origin+path,title:'My account',headings:[],alerts:[],blockers:humanCalls?[]:['The page is showing a CAPTCHA or security challenge.'],forms:path==='/register'?[registration]:[],text:'My account',busy:false});
    const page={url:()=>origin+path,on:vi.fn(),waitForTimeout:vi.fn(),evaluate:vi.fn(async(script:string)=>{
        if(script===PAGE_EVIDENCE_SCRIPT||script.includes('const busy'))return snapshot();
        if(script===ACCOUNT_EVIDENCE_SCRIPT)return {links:[],signedIn:registered};
        if(script===RECEIPT_INSPECTION_SCRIPT)return {links:[],entries:[]};
        return path==='/register'?[registration]:[];
    }),goto:vi.fn(async(url:string)=>{expect(await policy(url,'GET')).toBe(true);path=new URL(url).pathname;})};
    mocks.openPage.mockImplementation(async(_input,options,_write,callback)=>{policy=options.requestPolicy;return callback(page,origin,null);});
    const result=await submitPublicListing({url:origin+'/submit',targetUrl:'https://company.example/',companyName:'Our Company',description:'Approved description',contactEmail:'team@company.example',accountAccess:true,fields:[]},{allowInsecure:true,
        decide:async observation=>{expect(observation.receiptCheck).toBeUndefined();return {action:'handoff',reason:'Listing form needs inspection'};},
        humanHandoff:async()=>{humanCalls++;if(humanCalls>1)return false;path='/register';expect(await policy(origin+'/register','POST')).toBe(true);registered=true;path='/account';return true;},
    });
    expect(page.goto).toHaveBeenCalledWith(origin+'/submit',expect.anything());
    expect(result.status).toBe('manual');
    expect(result.account).toMatchObject({status:'signed_in',passwordManaged:false});
});
