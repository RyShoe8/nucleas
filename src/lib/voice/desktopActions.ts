import {screenRoot,typeInto} from './readScreen';
import { useLayoutEffect, useRef } from 'react';
import type { OsVoiceScope } from './osVoiceIntent';

export type Feature = 'commands'|'editing'|'team'|'verification'|'diagnostics';
export const features:Record<Feature,string>={commands:'Quick commands',editing:'Conversational editing',team:'Parallel assignments',verification:'Action verification',diagnostics:'Reliability measurements'};
export function enabled(key:Feature){
    try{return typeof localStorage==='undefined'||localStorage.getItem('nucleas.feature.'+key)!=='off';}catch{return true;}
}
export function measure(route:'local'|'cloud'|'command'|'assistant',start:number,ok:boolean){
    if(!enabled('diagnostics'))return;
    try{
        const entries=timings();
        entries.push({at:Date.now(),route,ms:Math.round(performance.now()-start),ok});
        localStorage.setItem('nucleas.timings',JSON.stringify(entries.slice(-300)));
    }catch{/* Diagnostics never block a command. */}
}
export function timings():{at:number;route:string;ms:number;ok:boolean}[]{
    try{
        const rows=JSON.parse(localStorage.getItem('nucleas.timings')||'[]');
        return Array.isArray(rows)?rows.filter(r=>r && Number.isFinite(r.ms)&&r.at>Date.now()-30*86400000):[];
    }catch{return [];}
}

// Only active surfaces register handlers. No document content is retained outside the component.
type ActionResult={message:string;verified?:()=>boolean;failed?:boolean};
export interface SurfaceAction {
    id:string;
    companyId?:string;
    element:HTMLElement|null;
    match:(text:string)=>boolean;
    execute:(text:string,valid:()=>boolean)=>ActionResult|Promise<ActionResult>;
}
const actions=new Map<symbol,()=>SurfaceAction>();
export function useSurfaceAction(action:Omit<SurfaceAction,'element'>,active=true){
    const element=useRef<HTMLDivElement>(null);
    const current=useRef(action);
    useLayoutEffect(()=>{current.current=action;});
    useLayoutEffect(()=>{
        if(!active)return;
        const key=Symbol();
        actions.set(key,()=>({...current.current,element:element.current}));
        return ()=>{actions.delete(key);};
    },[active]);
    return element;
}
export async function runSurfaceAction(raw:string,scope:OsVoiceScope,cancelled=()=>false){
    if(!enabled('commands') || typeof document==='undefined')return;
    const text=raw.trim().replace(/[.?!]+$/,'').replace(/^please\s+/i,'');
    const {root}=screenRoot();
    if(enabled('editing')){
        const edit=await editVisibleDraft(root,text,cancelled);
        if(edit)return edit;
    }
    if(!actions.size)return;
    const matches=[...actions.values()].map(get=>get()).filter(a=>a.element?.isConnected && root.contains(a.element) && a.element.getClientRects().length &&
        (!a.companyId||a.companyId===scope.companyId) && a.match(text));
    const focused=matches.filter(a=>a.element?.contains(document.activeElement)||a.element?.closest('article')?.contains(document.activeElement));
    const options=focused.length?focused:matches;
    if(!options.length)return;
    if(options.length>1)return {success:false,message:'Select the item you mean, then ask again.'};
    const action=options[0];
    if(!action.element?.isConnected)return;
    const valid=()=>!cancelled()&&Boolean(action.element?.isConnected&&action.element.getClientRects().length&&screenRoot().root.contains(action.element));
    if(!valid())return {success:false,message:'The active view changed.'};
    const result=await action.execute(text,valid);
    if(result.failed)return {success:false,message:result.message};
    if(result.verified){
        for(let n=0;n<15;n++){
            if(result.verified())return {success:true,message:result.message};
            await new Promise(resolve=>setTimeout(resolve,50));
        }
        return {success:false,message:'I could not verify the change. Check the current window.'};
    }
    return {success:true,message:result.message};
}
export function editDraft(text:string,body:string,original:string,previous?:string){
    if(/^(?:show(?: me)?|restore|use) (?:the )?original(?: draft| version)?$/i.test(text))return original;
    if(/^(?:undo|undo (?:that|the last edit))$/i.test(text))return previous;
    const remove=/^(?:remove|delete|cut) (?:the )?(first|second|third|fourth|last|\d+)(?:st|nd|rd|th)? paragraph$/i.exec(text);
    if(remove){
        const paragraphs=body.split(/\n\s*\n/);
        const key=remove[1].toLowerCase();
        const n=({first:1,second:2,third:3,fourth:4,last:paragraphs.length} as Record<string,number>)[key]??Number(key);
        if(paragraphs.length<2 || !paragraphs[n-1])return;
        paragraphs.splice(n-1,1);
        return paragraphs.join('\n\n');
    }
    const change=/^replace (.+?) with (.+)$/i.exec(text);
    if(change && body.split(change[1]).length===2)return body.replace(change[1],()=>change[2]);
}
export function periodCommand(text:string){
    const match=/^(?:(?:show(?: me)?|use|switch|change|set|compare)(?: (?:this|that|it|the range|the chart))?(?: to| for| over)? )?(?:the )?(?:last |past )?([1-9]\d?) days?$/i.exec(text);
    return match&&Number(match[1])<=90?Number(match[1]):undefined;
}

const histories=new WeakMap<HTMLTextAreaElement,{key:string;original:string;last:string;undo:string[]}>();
async function editVisibleDraft(root:HTMLElement,text:string,cancelled:()=>boolean){
    const rewrite=/^(?:make|rewrite|shorten|expand|rephrase) (?:it|this|that|the (?:email|message|reply|plan|draft|copy))\b/i.test(text);
    if(!rewrite&&!/^(?:(?:show(?: me)?|restore|use) (?:the )?original|undo\b|replace |(?:remove|delete|cut) .+paragraph)/i.test(text))return;
    const fields=[...root.querySelectorAll<HTMLTextAreaElement>('textarea[data-voice-draft]')].filter(el=>el.getClientRects().length&&!el.disabled&&!el.readOnly&&!el.closest('[inert],[aria-hidden=true],[data-voice-private]'));
    if(!fields.length)return;
    const field=fields.find(el=>el===document.activeElement)??(fields.length===1?fields[0]:null);
    if(!field)return {success:false,message:'Focus the draft you want to edit.'};
    const key=field.dataset.voiceDraft??'';
    const body=field.value;
    const old=histories.get(field);
    const history=old?.key===key&&old.last===body?old:{key,original:body,last:body,undo:[] as string[]};
    let next=editDraft(text,body,history.original,history.undo.at(-1));
    if(rewrite&&body.trim()){
        const start=field.selectionStart,end=field.selectionEnd;
        const selected=end>start;
        const draft=selected?body.slice(start,end):body;
        const response=await fetch('/api/os/voice/command',{method:'POST',headers:{'content-type':'application/json'},signal:AbortSignal.timeout(45000),body:JSON.stringify({action:'edit_draft',instruction:text,draft})}).then(r=>r.ok?r.json():null).catch(()=>null);
        if(response?.draft)next=selected?body.slice(0,start)+response.draft+body.slice(end):response.draft;
    }
    if(next===undefined||!next.trim()||(field.maxLength>0&&next.length>field.maxLength))return {success:false,message:'No usable edit. Your draft is unchanged.'};
    if(cancelled()||field.value!==body||field.disabled||field.readOnly||!field.isConnected||!field.getClientRects().length||field.dataset.voiceDraft!==key||!screenRoot().root.contains(field))
        return {success:false,message:'The editor changed. I left it alone.'};
    typeInto(field,next,false);
    await new Promise(resolve=>setTimeout(resolve,100));
    if(!field.isConnected||field.value!==next)return {success:false,message:'The editor did not retain the change.'};
    histories.set(field,{...history,last:next,undo:/^undo/i.test(text)?history.undo.slice(0,-1):[...history.undo.slice(-19),body]});
    return {success:true,message:'Draft updated for review.'};
}
