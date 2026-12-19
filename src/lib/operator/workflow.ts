import {z} from 'zod';
import {abstractControls,type DesktopFrame} from './desktop';

export const hash=z.string().regex(/^[a-f0-9]{64}$/);
export const action=z.enum(['expand','collapse','up','down','select','check','uncheck']);
export const goal=z.enum(['visible','selected','checked','unchecked','expanded','collapsed']);
export const observation=z.array(z.object({
    key:hash,kind:z.string().regex(/^[A-Za-z]{1,24}$/),ops:z.array(action).max(7),
    scroll:z.number().min(0).max(100).nullable(),on:z.boolean().nullable(),selected:z.boolean().nullable()
}).strict()).max(80);
type View=z.infer<typeof observation>;
type Act=z.infer<typeof action>;
export type Objective={target:string;state:z.infer<typeof goal>};
export type Move={key:string;kind:string;op:Act};
export type Evidence={move:Move;before:View;after:View};
export type Tool={id:string;name:string;steps:Move[];views?:string[];objective:Objective;active:boolean};
export type Run={id:string;task:string;objective:Objective;revision:number;status:'active'|'paused'|'complete'|'abandoned';
    pending?:{move:Move;before:View};trace:Evidence[];reason?:string;toolId?:string};
export async function labelKey(label:string){
    const bytes=new TextEncoder().encode(label.trim().toLowerCase().replace(/\s+/g,' '));
    return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');
}
function canonical(view:View){
    return JSON.stringify(view.map(c=>[c.key,c.kind,[...c.ops].sort(),c.scroll,c.on,c.selected]));
}
export function viewKey(view:View){return labelKey(canonical(view));}
export async function observe(frame:DesktopFrame):Promise<View>{
    const safe=abstractControls(frame.controls);
    return Promise.all(frame.controls.map(async(c,i)=>({
        kind:safe[i].kind,key:await labelKey(c.label),ops:c.ops.filter((o):o is Act=>action.safeParse(o).success),
        on:c.on??null,selected:c.selected??null,scroll:c.scroll??null
    })));
}
export function reached(view:View,g:Objective){
    const rows=view.filter(c=>c.key===g.target);
    if(rows.length!==1)return false;
    const c=rows[0];
    switch(g.state){
        case 'visible':return true;
        case 'selected':return c.selected===true;
        case 'checked':return c.on===true;
        case 'unchecked':return c.on===false;
        case 'expanded':return c.ops.includes('collapse');
        case 'collapsed':return c.ops.includes('expand');
    }
}
export function resolve(view:View,m:Move){
    const indexes=view.flatMap((c,i)=>c.key===m.key&&c.kind===m.kind?[i]:[]);
    return indexes.length===1&&view[indexes[0]].ops.includes(m.op)?indexes[0]:-1;
}
export function verified({move:m,before,after}:Evidence){
    const i=resolve(before,m);
    const hits=after.filter(c=>c.key===m.key&&c.kind===m.kind);
    if(i<0||hits.length!==1)return false;
    const a=before[i],b=hits[0];
    switch(m.op){
        case 'down':return a.scroll!==null&&b.scroll!==null&&b.scroll>a.scroll;
        case 'up':return a.scroll!==null&&b.scroll!==null&&b.scroll<a.scroll;
        case 'select':return a.selected===false&&b.selected===true;
        case 'check':return a.on===false&&b.on===true;
        case 'uncheck':return a.on===true&&b.on===false;
        case 'expand':return b.ops.includes('collapse')&&!b.ops.includes('expand');
        case 'collapse':return b.ops.includes('expand')&&!b.ops.includes('collapse');
    }
}
export function sameView(a:View,b:View){
    return canonical(a)===canonical(b);
}
export function allowed(run:Run,before:View,move:Move){
    return run.status!=='complete'&&run.status!=='abandoned'&&!run.pending&&run.trace.length<24&&
        !reached(before,run.objective)&&resolve(before,move)>=0&&!run.trace.some(t=>sameView(t.before,before));
}
// Re-run the evidence as a fixture, including missing and ambiguous control tests.
// Tools contain no values, native IDs, coordinates or executable model output.
export function compile(run:Run){
    if(run.status!=='complete'||run.pending||!run.trace.length)return null;
    for(const [i,t] of run.trace.entries()){
        const index=resolve(t.before,t.move);
        if(!verified(t)||reached(t.before,run.objective)||verified({...t,after:t.before})||
            resolve(t.before.filter((_,j)=>j!==index),t.move)!==-1||
            resolve([...t.before,t.before[index]],t.move)!==-1||
            (i>0&&!sameView(run.trace[i-1].after,t.before)))return null;
    }
    return reached(run.trace[run.trace.length-1].after,run.objective)?run.trace.map(t=>t.move):null;
}

// A prior task is a navigation hint, never permission to press a button or change data.
export function learnedNavigation(run:Run,before:View,history:Run[]):Move|undefined {
    const choices=new Map<string,Move>();
    for(const past of history){
        if(past.toolId || past.id===run.id || past.task.trim()!==run.task.trim() ||
            past.objective.state!==run.objective.state || past.objective.target!==run.objective.target)continue;
        const evidence=past.trace[run.trace.length];
        if(!evidence||!sameView(before,evidence.before)||!compile(past))continue;
        const move=evidence.move;
        if(!['up','down','expand'].includes(move.op)||!allowed(run,before,move))return;
        if(!run.trace.every((entry,i)=>sameView(entry.before,past.trace[i].before)&&sameView(entry.after,past.trace[i].after)))continue;
        choices.set([move.key,move.kind,move.op].join('/'),move);
    }
    return choices.size===1?[...choices.values()][0]:undefined;
}

// Automatic reuse is restricted to approved navigation. A saved tool containing
// selections or toggles always requires an explicit request to run that tool.
export async function approvedNavigation(tools:Tool[],objective:Objective,view:View){
    const stamp=await viewKey(view);
    const candidates=tools.filter(t=>t.active&&t.steps.length>0&&t.views?.length===t.steps.length&&
        t.views[0]===stamp&&t.objective.target===objective.target&&t.objective.state===objective.state&&
        t.steps.every(m=>['expand','up','down'].includes(m.op))&&resolve(view,t.steps[0])>=0);
    return candidates.length===1?candidates[0]:undefined;
}
