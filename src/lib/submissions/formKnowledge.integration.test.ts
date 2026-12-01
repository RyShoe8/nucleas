import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import mongoose, { Types } from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server-core';
import { FormKnowledge } from '@/lib/models/FormKnowledge';
import { learnFormAction, readFormKnowledge } from './formKnowledge';
import type { FormDecision, FormObservation, GuidedSubmissionReply } from './formAgent';

let db:MongoMemoryServer;
const organizationId=String(new Types.ObjectId()), otherOrg=String(new Types.ObjectId());
const input={url:'https://directory.example/submit',targetUrl:'https://private-company.example/',companyName:'Private Company',contactEmail:'private@company.example',description:'Private company copy',fields:[]};
const observation:FormObservation={step:2,url:'https://directory.example/new?token=secret',title:'Submit product',headings:[],alerts:[],blockers:[],forms:[{
    selector:'#private-form',action:'https://directory.example/save?token=secret',method:'post',button:'#private-send',text:'Free listing',blocked:[],
    fields:[{label:'Product Name',name:'name',type:'text',required:true,selector:'#private-name',options:[]},
        {label:'Category',name:'category',type:'combobox',required:true,selector:'#private-category',options:[{label:'Gambling',value:'private-category-id',selector:'#private-option'}]}],
    buttons:[{label:'Free',selector:'#private-send',action:'https://directory.example/save',method:'post',step:'submit'}],
}]};
const mapping:FormDecision={action:'advance',form:0,button:0,mappings:[{field:0,source:0}],reason:'Approved company name.'};
const success:GuidedSubmissionReply={state:'finished',result:{status:'submitted',url:'https://directory.example/done',message:'Received',confirmation:'Submission received',steps:[{number:2,kind:'submit',url:'https://directory.example/done',fields:['Product Name'],outcome:'confirmed'}]}};
beforeAll(async()=>{db=await MongoMemoryServer.create();await mongoose.connect(db.getUri('form_knowledge'));await FormKnowledge.init();},120_000);
beforeEach(async()=>{await FormKnowledge.deleteMany({});});
afterAll(async()=>{await mongoose.disconnect();await db.stop();});

it('shares verified mechanics across companies in one organization without retaining company values, query strings or selectors',async()=>{
    expect(await learnFormAction(organizationId,input,observation,mapping,success)).toBe(true);
    const hints=await readFormKnowledge(organizationId,observation,{...input,companyName:'Different Company',contactEmail:'another@company.example'});
    expect(hints).toEqual([expect.objectContaining({mappings:[{field:0,source:0,verified:1}],buttons:[{button:0,verified:1}],confirmedSubmissions:1})]);
    const stored=JSON.stringify(await FormKnowledge.find({}).lean());
    for(const secret of ['Private Company','private@','Private company copy','private-company','private-category-id','Gambling','#private','token=secret'])expect(stored).not.toContain(secret);
    expect(await readFormKnowledge(otherOrg,observation,input)).toEqual([]);
});
it('ignores a changed form version and expired knowledge',async()=>{
    await learnFormAction(organizationId,input,observation,mapping,success);
    const changed=structuredClone(observation);changed.forms[0].fields[0].required=false;
    expect(await readFormKnowledge(organizationId,changed,input)).toEqual([]);
    const constrained=structuredClone(observation);constrained.forms[0].fields[0].constraints={maxlength:'20'};
    expect(await readFormKnowledge(organizationId,constrained,input)).toEqual([]);
    await FormKnowledge.updateMany({},{$set:{expiresAt:new Date(0)}});
    expect(await readFormKnowledge(organizationId,observation,input)).toEqual([]);
});
it('learns search and selection behavior only after the browser verifies it',async()=>{
    const inspect:FormDecision={action:'inspect',form:0,field:1,source:2,search:'company',reason:'Search'};
    const reply:GuidedSubmissionReply={state:'waiting',sessionId:'session',revision:2,observation:{...observation,controlResult:{action:'inspect',form:0,field:1,verified:true,searched:true}}};
    expect(await learnFormAction(organizationId,input,observation,inspect,reply)).toBe(true);
    const choose:FormDecision={action:'choose',form:0,field:1,option:0,reason:'Choose'};
    reply.observation.controlResult={action:'choose',form:0,field:1,verified:true};
    expect(await learnFormAction(organizationId,input,observation,choose,reply)).toBe(true);
    expect(await readFormKnowledge(organizationId,observation,input)).toEqual([expect.objectContaining({pickers:[{field:1,searchPreviouslyNeeded:true,verifiedSelections:1}],verifiedSteps:2})]);
});
it('records failures as counterexamples without promoting a selection or mapping',async()=>{
    const action:FormDecision={action:'choose',form:0,field:1,option:8,reason:'Invalid choice'};
    const after:GuidedSubmissionReply={state:'waiting',sessionId:'session',revision:2,observation:{...observation,feedback:'Category: option 8 was not shown.'}};
    expect(await learnFormAction(organizationId,input,observation,action,after)).toBe(false);
    expect(await readFormKnowledge(organizationId,observation,input)).toEqual([expect.objectContaining({mappings:[],pickers:[],previousFailures:{unobserved_option:1}})]);
});
it('does not learn from an uncertain send, running request, model assertion or unverified click',async()=>{
    for(const after of [{state:'running',sessionId:'session',revision:2},{state:'finished',result:{status:'uncertain',url:input.url,message:'No confirmation'}},{state:'finished',result:{status:'submitted',url:input.url,message:'Model said it worked',confirmation:'Claim without verified step'}}] as GuidedSubmissionReply[]){
        expect(await learnFormAction(organizationId,input,observation,mapping,after)).toBe(false);
    }
    expect(await FormKnowledge.countDocuments()).toBe(0);
});
it('keeps verified earlier steps even when a later step needs a person',async()=>{
    const result:GuidedSubmissionReply={state:'finished',result:{status:'manual',url:input.url,message:'Next step needs a person',steps:[{number:2,kind:'continue',url:input.url,fields:['Product Name'],outcome:'advanced'}]}};
    expect(await learnFormAction(organizationId,input,observation,mapping,result)).toBe(true);
    expect(await readFormKnowledge(organizationId,observation,input)).toEqual([expect.objectContaining({mappings:[{field:0,source:0,verified:1}]})]);
});
it('does not learn an ambiguous send until the planner verifies its continuation',async()=>{
    const next:FormObservation={...observation,step:3,continuation:{afterStep:2,button:'Free',candidateForms:[0]}};
    const reply:GuidedSubmissionReply={state:'waiting',sessionId:'session',revision:3,observation:next};
    expect(await learnFormAction(organizationId,input,observation,mapping,reply)).toBe(false);
    delete next.continuation;
    expect(await learnFormAction(organizationId,input,observation,mapping,reply)).toBe(true);
});
it('merges concurrent verified observations without losing counts',async()=>{
    await Promise.all(Array.from({length:5},()=>learnFormAction(organizationId,input,observation,mapping,success)));
    expect(await FormKnowledge.countDocuments()).toBe(1);
    expect(await readFormKnowledge(organizationId,observation,input)).toEqual([expect.objectContaining({mappings:[{field:0,source:0,verified:5}],confirmedSubmissions:5})]);
});
