import 'server-only';
import { createHash } from 'node:crypto';
import { Types } from 'mongoose';
import { FormKnowledge } from '@/lib/models/FormKnowledge';
import { formSources, type FormDecision, type FormObservation, type GuidedSubmissionReply } from './formAgent';
import type { PublicForm, PublicFormField, PublicSubmissionInput } from './publicForm';

const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const descriptor = (field: PublicFormField) => ({ label: field.label.slice(0,200), name: field.name.slice(0,200), type: field.type });
const pathOf = (url: string) => new URL(url).pathname;
const buttonDescriptor = (button: NonNullable<PublicForm['buttons']>[number]) => ({ label: button.label, method: button.method, step: button.step, actionPath: pathOf(button.action) });
const signature = (form: PublicForm) => hash({ version:1, action:pathOf(form.action), method:form.method,
    fields:form.fields.map(field=>({...descriptor(field),required:field.required,constraints:field.constraints})),
    buttons:form.buttons?.map(button=>({label:button.label,method:button.method,step:button.step,action:pathOf(button.action)})),blocked:form.blocked });
export const formKnowledgeKey=(observation:FormObservation)=>hash([new URL(observation.url).origin,pathOf(observation.url),observation.forms.map(signature)]);
function scope(organizationId: string, observation: FormObservation, form: PublicForm) {
    const page=new URL(observation.url);
    if(!Types.ObjectId.isValid(organizationId)||page.protocol!=='https:'||page.username||page.password||new URL(form.action).origin!==page.origin)throw Error('Invalid form learning scope.');
    return {organizationId:new Types.ObjectId(organizationId),origin:page.origin,path:page.pathname,signature:signature(form)};
}
type Mapping = {field:ReturnType<typeof descriptor>;sourceLabel:string;verified:number;verifiedAt?:Date};
type Picker = {field:ReturnType<typeof descriptor>;searched?:number;opened?:number;selected?:number;verifiedAt?:Date};
type Button = {control:ReturnType<typeof buttonDescriptor>;verified:number;verifiedAt?:Date};
const recent=(date?:Date)=>!!date&&new Date(date).getTime()>Date.now()-90*86400_000;
/** Reusable mechanics only: never company values, selected categories/competitors, credentials or selectors. */
export async function readFormKnowledge(organizationId:string, observation:FormObservation, input:PublicSubmissionInput) {
    const hints:unknown[]=[];
    for(const [index,form] of observation.forms.slice(0,3).entries()){
        const row=await FormKnowledge.findOne({...scope(organizationId,observation,form),expiresAt:{$gt:new Date()}}).maxTimeMS(1500).lean();
        if(!row)continue;
        const mappings=Object.values((row.mappings??{}) as Record<string,Mapping>).flatMap(mapping=>{
            const field=form.fields.findIndex(field=>hash(descriptor(field))===hash(mapping.field));
            const sources=formSources(input).map((source,index)=>({source,index})).filter(({source})=>source.label===mapping.sourceLabel);
            return field>=0&&sources.length===1&&mapping.verified>0&&recent(mapping.verifiedAt)?[{field,source:sources[0].index,verified:mapping.verified}]:[];
        }).slice(0,20);
        const pickers=Object.values((row.pickers??{}) as Record<string,Picker>).flatMap(picker=>{
            const field=form.fields.findIndex(field=>hash(descriptor(field))===hash(picker.field));
            return field>=0&&recent(picker.verifiedAt)?[{field,searchPreviouslyNeeded:!!picker.searched,...(picker.opened?{verifiedOpens:picker.opened}:{}),verifiedSelections:picker.selected??0}]:[];
        }).slice(0,12);
        const buttons=Object.values((row.buttons??{}) as Record<string,Button>).flatMap(button=>{
            const matches=(form.buttons??[]).map((control,index)=>({control,index})).filter(({control})=>hash(buttonDescriptor(control))===hash(button.control));
            return matches.length===1&&button.verified>0&&recent(button.verifiedAt)?[{button:matches[0].index,verified:button.verified}]:[];
        }).slice(0,10);
        hints.push({form:index,mappings,pickers,buttons,previousFailures:row.failures??{},verifiedSteps:row.verifiedSteps,confirmedSubmissions:row.confirmedSubmissions});
    }
    return hints;
}

/** Only browser evidence promotes a step. Failures are counterexamples, never successful recipes. */
export async function learnFormAction(organizationId:string,input:PublicSubmissionInput,before:FormObservation,action:FormDecision,after:GuidedSubmissionReply):Promise<boolean> {
    if(!('form' in action)||action.form===undefined||action.action==='account'||action.action==='verify_account'||after.state==='running')return false;
    const form=before.forms[action.form];if(!form)return false;
    const scopeKey=scope(organizationId,before,form);
    const set:Record<string,unknown>={expiresAt:new Date(Date.now()+90*86400_000)};
    const inc:Record<string,number>={};
    let verified=false;
    if(action.action==='advance'){
        verified=after.state==='waiting' ? after.observation.step>before.step && !after.observation.feedback && !after.observation.continuation
            : after.result.steps?.some(step=>step.number===before.step&&['advanced','confirmed'].includes(step.outcome??''))===true;
        if(verified){
            const button=form.buttons?.[action.button];
            if(button){const key=hash(buttonDescriptor(button));set[`buttons.${key}.control`]=buttonDescriptor(button);set[`buttons.${key}.verifiedAt`]=new Date();inc[`buttons.${key}.verified`]=1;}
            for(const mapping of action.mappings){
                if('text' in mapping)continue;
                const field=form.fields[mapping.field],source=formSources(input)[mapping.source];
                if(!field||!source||field.type==='combobox'||mapping.option!==undefined)continue;
                const key=hash([descriptor(field),source.label]);
                set[`mappings.${key}.field`]=descriptor(field);set[`mappings.${key}.sourceLabel`]=source.label;set[`mappings.${key}.verifiedAt`]=new Date();
                inc[`mappings.${key}.verified`]=1;
            }
            if(after.state==='finished'&&after.result.status==='submitted'&&after.result.confirmation)inc.confirmedSubmissions=1;
        }
    }else if(action.action==='inspect'||action.action==='choose'){
        const result=after.state==='waiting'?after.observation.controlResult:undefined;
        const field=form.fields[action.field];
        verified=!!field&&!!result?.verified&&result.action===action.action&&result.form===action.form&&result.field===action.field;
        if(verified&&field){const key=hash(descriptor(field));set[`pickers.${key}.field`]=descriptor(field);set[`pickers.${key}.verifiedAt`]=new Date();inc[`pickers.${key}.${action.action==='choose'?'selected':result?.searched?'searched':'opened'}`]=1;}
    }
    if(verified)inc.verifiedSteps=1;
    else {
        const feedback=after.state==='waiting'?after.observation.feedback??'':after.result.stop?.reasons.join(' ')??'';
        const code=/not (?:observed|shown)|option \d+ was not shown/i.test(feedback)?'unobserved_option':/no (?:verified )?choices|no options/i.test(feedback)?'search_needed':/no longer|page changed|form changed|changed during filling/i.test(feedback)?'changed_controls':/did not confirm.*selected/i.test(feedback)?'unconfirmed_selection':null;
        if(action.action==='inspect'&&!action.search&&form.fields[action.field]){
            const key=hash(descriptor(form.fields[action.field]));
            set[`pickers.${key}.field`]=descriptor(form.fields[action.field]);
            set[`pickers.${key}.opened`]=0;
        }else if(!code)return false;
        if(code)inc[`failures.${code}`]=1;
    }
    const update={$set:set,...(Object.keys(inc).length?{$inc:inc}:{}),$setOnInsert:scopeKey};
    try{await FormKnowledge.updateOne(scopeKey,update,{upsert:true,setDefaultsOnInsert:false,maxTimeMS:1500});}
    catch(error){if((error as {code?:number}).code!==11000)throw error;await FormKnowledge.updateOne(scopeKey,update,{maxTimeMS:1500});}
    return verified;
}
