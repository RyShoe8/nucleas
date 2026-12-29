import {expect,it} from 'vitest';
import {menuObservation,bindMenuDecision,menuWindow} from './nativeMenu';
import type {PublicSubmissionInput,PublicFormField} from '../../src/lib/submissions/publicForm';
import {validateFormDecision,type FormObservation} from '../../src/lib/submissions/formAgent';

const input:PublicSubmissionInput={nativeMenu:true,url:'https://dir.example/',targetUrl:'https://business.example/',companyName:'Company',description:'Gambling community',fields:[{label:'Category',value:'Games'}]};
const field:PublicFormField={type:'select',label:'Category',selector:'#cat',name:'category',required:true,
    options:Array.from({length:1201},(_,i)=>({label:i===39?'Games':i===264?'Gambling':i===1200?'Late entry':'Branch '+i,value:String(i)}))};
const full={url:input.url,step:1,title:'Free listing',headings:[],alerts:[],blockers:[],forms:[{action:input.url,method:'post',text:'Free',blocked:[],fields:[field],selector:'form',button:'button'}]} as FormObservation;
const view=menuObservation(full,input);
it.each([undefined,false])('preserves original option indexes and the old size limit without negotiated menus (%s)',nativeMenu=>{
    const legacy=menuObservation(full,{...input,nativeMenu});
    expect(legacy.forms[0].fields[0].options).toEqual(field.options.slice(0,80));
    expect(legacy.forms[0].fields[0].menu).toBeUndefined();
    expect(bindMenuDecision({...choose,option:39},legacy,full)).toMatchObject({option:39});
    expect(bindMenuDecision({...choose,option:81},legacy,full)).toMatchObject({option:-1});
});
const choose={action:'choose',form:0,field:0,option:0,reason:'Observed category'} as const;
it('ranks an exact hint and a topic match without selecting either, and pages without gaps',()=>{
    expect(view.forms[0].fields[0].options.slice(0,2).map(o=>o.value)).toEqual(['39','264']);
    const ids=new Set<string>();
    for(let offset=0;offset<1201;offset+=10){
        const slice=menuWindow(field,input,{search:'',field:0,form:0,offset});
        expect(slice.menu?.total).toBe(1201);
        for(const o of slice.options)ids.add(o.value);
    }
    expect(ids.size).toBe(1201);
});
it('binds a late choice only inside the observation that exposed it',()=>{
    const late=menuObservation(full,input,{form:0,field:0,offset:0,search:'late'});
    expect(bindMenuDecision(choose,late,full)).toMatchObject({option:1200});
    expect(bindMenuDecision(choose,late,structuredClone(full))).toMatchObject({option:-1});
    const advance={action:'advance' as const,form:0,button:0,mappings:[{field:0,source:3,option:0}],reason:'Use this option'};
    expect(bindMenuDecision(advance,late,full)).toMatchObject({mappings:[{option:1200}]});
    const empty=menuObservation(full,input,{form:0,field:0,offset:0,search:'unobserved'});
    expect(empty.forms[0].fields[0].menu).toMatchObject({total:1201,matches:0});
    expect(validateFormDecision(choose,empty,input)).toMatch(/not shown/);
});
it('does not turn a ranked paid listing into a selected option',()=>{
    const paid={...view,forms:[{...view.forms[0],fields:[{...field,options:[{value:'1',label:'Featured listing $75'}]}]}]};
    expect(validateFormDecision(choose,paid,input)).toMatch(/free/);
});
it('keeps equal labels distinct and rejects stale paging',()=>{
    const options=[{value:'a',label:'Books'},{value:'b',label:'Books'}];
    const list=menuWindow({...field,options},input,{form:0,field:0,search:'books',offset:0});
    expect(list.options).toEqual(options);
    const next={action:'inspect' as const,form:0,field:0,offset:10,reason:'Next choices'};
    expect(validateFormDecision(next,view,input)).toBeNull();
    expect(validateFormDecision({...next,search:'Changed'},view,input)).toMatch(/offset/);
    expect(validateFormDecision({...next,offset:9},view,input)).toMatch(/offset/);
});
