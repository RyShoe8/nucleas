import {z} from 'zod';
import {canInspect} from './controller';
import {validateFormDecision,type FormObservation,type FormDecision} from '../submissions/formAgent';
import type {PublicSubmissionInput} from '../submissions/publicForm';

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
