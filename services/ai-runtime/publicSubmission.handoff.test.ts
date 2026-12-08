import {expect,it,vi} from 'vitest';
const mocks=vi.hoisted(()=>({openPage:vi.fn()}));
vi.mock('./adminForms',()=>({openPage:mocks.openPage}));
import {submitPublicListing} from './publicSubmission';
import {PAGE_EVIDENCE_SCRIPT,ACCOUNT_EVIDENCE_SCRIPT} from './publicFormInspection';
import {RECEIPT_INSPECTION_SCRIPT} from '../../src/lib/submissions/receiptInspection';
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
