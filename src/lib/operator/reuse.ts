import {z} from 'zod';
import {canInspect} from './controller';
import {formSources,recoverableField,validateFormDecision,type FormObservation,type FormDecision} from '../submissions/formAgent';
import type {PublicSubmissionInput} from '../submissions/publicForm';

const verifiedLayout=z.object({
    form:z.literal(0),previousFailures:z.record(z.number()),confirmedSubmissions:z.number().int().positive(),
    mappings:z.array(z.object({field:z.number().int().nonnegative(),source:z.number().int().nonnegative(),verified:z.number().int()}))
});

// Suggestions contain only control and source indexes scoped to an exact form
// signature. Require an independent match to this company's current public facts.
// Never choose an option, an account action, an opt-in or a send button.
export function replayPublicField(o:FormObservation,input:PublicSubmissionInput,knowledge:unknown[]):FormDecision|undefined{
    if(process.env.NUCLEAS_OPERATOR_DISABLED==='1'||!canInspect(o)||o.alerts.length||o.feedback||o.forms.length!==1||knowledge.length!==1)return;
    const row=verifiedLayout.safeParse(knowledge[0]);
    if(!row.success||Object.values(row.data.previousFailures).some(Boolean))return;
    const sources=formSources(input);
    for(const m of row.data.mappings){
        const f=o.forms[0].fields[m.field];
        if(m.verified<2||m.source>2||!f||!['url','text','textarea'].includes(f.type)||f.question||
            row.data.mappings.filter(x=>x.field===m.field).length!==1 ||
            o.forms[0].fields.filter(x=>x.name===f.name&&x.label===f.label).length!==1)continue;
        const fresh=recoverableField(o,input,0,m.field);
        if(fresh && fresh.value===sources[m.source].value)
            return {action:'prefill',form:0,field:m.field,reason:'Fill one required field from the current approved listing and verify it.'};
    }
}

const hint=z.object({form:z.number().int().nonnegative(),previousFailures:z.record(z.number()),
    pickers:z.array(z.object({field:z.number().int().nonnegative(),verifiedOpens:z.number().int().nonnegative().default(0),searchPreviouslyNeeded:z.boolean()}))});

// An open is a read of available options. Never replay choices, text, account or send actions.
export function replayPicker(o:FormObservation,input:PublicSubmissionInput,knowledge:unknown[]):FormDecision|undefined{
    if(process.env.NUCLEAS_OPERATOR_DISABLED==='1'||!canInspect(o)||o.alerts.length||o.feedback||o.forms.length!==1)return;
    try{if(new URL(o.url).origin!==new URL(input.url).origin)return;}catch{return;}
    for(const item of knowledge){
        const row=hint.safeParse(item);
        if(!row.success||Object.values(row.data.previousFailures).some(Boolean))continue;
        const form=row.data.form;
        for(const saved of row.data.pickers){
            const field=saved.field,x=o.forms[form]?.fields[field];
            if(!x||saved.verifiedOpens<2||saved.searchPreviouslyNeeded||!x.required||x.type!=='combobox'||x.filled||x.selected||
                x.options.length||x.picker?.open||x.picker?.loading||x.selectedLabels?.length)continue;
            const action:FormDecision={action:'inspect',form,field,reason:'Open a required picker verified on this layout before. Check current options before choosing.'};
            if(!validateFormDecision(action,o,input))return action;
        }
    }
}
