import { z } from 'zod';
import { askEngine } from '../ai/engine/ask';
import { browserWorkerCall } from '../ai/tools/browserClient';
import type { ModelStep, ModelPathLevel } from '../jobs/modelPath';
import { recoverableField, validateFormDecision, type FormObservation, type FormDecision } from '../submissions/formAgent';
import type { PublicSubmissionInput } from '../submissions/publicForm';
import { canInspect, operatorMode, type OperatorRun, type Scope } from './controller';

const schema=z.object({frame:z.object({
    image:z.string().max(450000).regex(/^data:image\/png;base64,[a-zA-Z0-9+/=]+$/),
    fingerprint:z.string().regex(/^[a-f0-9]{24}$/), targets:z.array(z.string().regex(/^\d+-\d+$/)).max(40)
})});
export async function inspectStall(owner:Scope & {userId:string; projectId?:string}, input:PublicSubmissionInput, o:FormObservation,
    run:OperatorRun, sessionId:string, revision:number, deadline:number, level:ModelPathLevel, attempts:ModelStep[], signal:AbortSignal)
    :Promise<{proposal?:string; action?:FormDecision; frameKey?:string}> {
    const mode=operatorMode(owner);
    if(mode==='off'||!canInspect(o)||Date.now()+14000>deadline)return {};
    const profiles=(process.env.NUCLEAS_OPERATOR_VISION_PROFILES||'').split(',').map(s=>s.trim()).filter(Boolean);
    if(!profiles.length)return {};
    try {
        const result=schema.safeParse(await browserWorkerCall('/submissions/listing',{mode:'operator_frame',sessionId,revision},{timeoutMs:4000,signal}));
        if(!result.success)return {proposal:'Frame unavailable'};
        const {image,fingerprint,targets}=result.data.frame;
        const choices=targets.filter(id=>{
            const [i,j]=id.split('-').map(Number);
            const field=o.forms[i]?.fields[j];
            return field?.type==='combobox' ? field.required && !field.selected && !field.filled && !field.options.length :
                !!recoverableField(o,input,i,j);
        });
        if(!choices.length)return {proposal:'No eligible control'};
        const levels:ModelPathLevel[]=mode==='pilot' && (level==='medium'||level==='high') ? ['free','medium']:['free'];
        for(const route of levels) {
            if(Date.now()+10000>deadline || !run.reserveVision(o.step)) break;
            const valid=(s:string)=>s.trim()==='stop'||choices.includes(s.trim());
            const answer=await askEngine({organizationId:owner.organizationId, userId:owner.userId,projectId:owner.projectId,
                allowedProfiles:profiles,need:'vision',level:route,images:[image],signal,maxTokens:40,maxAttempts:1,
                attemptTimeoutMs:10000,attemptDeadlineAt:deadline,
                system:'Inspect a redacted form layout. Green is complete. A star marks required. Reply only with the ID of the first unanswered required control from the allowed IDs in visual reading order, or stop. Never submit or select an option.',
                user:'Allowed IDs '+JSON.stringify(choices),validate:s=>valid(s)?null:'Invalid control ID',
                onAttempt:a=>attempts.push({stage:'review',note:'Inspect redacted form layout',source:a.source??'auto',level:route,model:a.model,
                    free:a.free,costMicros:a.costMicros,fallback:route!=='free',reason:'Structured browser stalled. Check approved empty fields only.',
                    ...(a.error?{error:'Layout analysis failed'}:{})})});
            if(!answer || !valid(answer.text))continue;
            const id=answer.text.trim();
            if(id==='stop')return {proposal:'stop'};
            const [form,field]=id.split('-').map(Number);
            const action:FormDecision=o.forms[form].fields[field].type==='combobox'?
                {action:'inspect',form,field,reason:'Inspect a required picker identified in the current layout.'}:
                {action:'prefill',form,field,reason:'Fill one required field with the verified prepared value.'};
            const proposal=action.action+' '+id;
            if(mode!=='pilot' || operatorMode(owner)!=='pilot' || validateFormDecision(action,o,input))return {proposal};
            return {proposal,action,frameKey:fingerprint};
        }
        return {proposal:'No validated decision'};
    } catch {return {proposal:'Layout analysis unavailable'};}
}
