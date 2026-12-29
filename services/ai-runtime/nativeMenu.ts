import type { PublicFormField, PublicSubmissionInput } from '../../src/lib/submissions/publicForm';
import type { FormDecision, FormObservation } from '../../src/lib/submissions/formAgent';

const normalize = (s:string) => s.normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();
const words = (s:string) => new Set(normalize(s).split(' ').filter(w => w.length>2 && !/^(the|and|for|with|your|our|from|are|this|that|their|you|www|com)$/.test(w)));
export type MenuQuery = { form:number; field:number; search:string; offset:number };
const PAGE=10;

/** Rank for discovery only. Never pick a category from a score. References in
 * the returned window are local to one revision of the worker's session. */
export function menuWindow(field:PublicFormField,input:PublicSubmissionInput,query?:MenuQuery): PublicFormField {
    const search=normalize(query?.search??'');
    const hints=input.fields.filter(f=>[field.name,field.label].some(label=>label&&normalize(label)===normalize(f.label))
        || (/cat|industr|sector/i.test(field.name+' '+field.label)&&/category|industr|sector/i.test(f.label)))
        .map(f=>normalize(f.value.split(/\s+[(\[]/)[0])).filter(Boolean);
    const terms=words(hints.join(' '));
    const context=words(input.companyName+' '+input.description);
    const searchable=field.options.map((option,i)=>{
        const name=normalize(option.label);
        const tokens=words(name);
        let rank=0;
        if(search) rank=name===search?3:name.includes(search)?2:search.split(' ').every(w=>name.includes(w))?1:0;
        else if(field.options.length>PAGE) {
            if(hints.includes(name))rank+=100;
            for(const w of tokens)rank+=(terms.has(w)?6:0)+(context.has(w)?2:0);
        }
        return {option,i,rank};
    }).filter(x=>!search||x.rank>0).sort((a,b)=>b.rank-a.rank||a.i-b.i);
    const offset=query?.offset??0;
    const options=searchable.slice(offset,offset+PAGE).map(x=>x.option);
    return {...field, options, menu:{total:field.options.length,matches:searchable.length,offset,search:query?.search.trim()??'',
        ...(offset+options.length<searchable.length?{next:offset+options.length}:{})}};
}

export function menuObservation(o:FormObservation,input:PublicSubmissionInput,query?:MenuQuery):FormObservation{
    // Older clients send no capability. Keep the old option order and response
    // bound for them, including after a deployment rollback.
    if(input.nativeMenu!==true)return {...o,forms:o.forms.map(form=>({...form,fields:form.fields.map(field=>
        field.type==='select'?{...field,options:field.options.slice(0,80)}:field)}))};
    return {...o,forms:o.forms.map((form,i)=>({...form,fields:form.fields.map((field,j)=>
        field.type==='select'?menuWindow(field,input,query?.form===i&&query.field===j?query:undefined):field)}))};
}

/** Rebind only options in the exact immutable window shown for this revision.
 * The caller also rechecks against live DOM before filling. */
export function bindMenuDecision(a:FormDecision,view:FormObservation,full:FormObservation):FormDecision {
    if(a.action!=='choose'&&a.action!=='advance')return a;
    const form=a.form;
    function resolve(index:number,choice:number){
        const field=full.forms[form]?.fields[index];
        if(field?.type!=='select')return choice;
        const shown=view.forms[form]?.fields[index]?.options[choice];
        return shown?field.options.indexOf(shown):-1;
    }
    if(a.action==='choose')return {...a,option:resolve(a.field,a.option)};
    return {...a,mappings:a.mappings.map(m=>'option' in m&&m.option!==undefined?{...m,option:resolve(m.field,m.option)}:m)};
}
