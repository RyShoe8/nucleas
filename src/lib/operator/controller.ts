import { createHash } from 'node:crypto';
import type { FormObservation, FormDecision } from '../submissions/formAgent';

export type Scope = {organizationId:string; companyId?:string};
export type Mode = 'off'|'observe'|'pilot';
export type OperatorEvent = {
    mode?:Mode; step:number; state:string; proposed:string; executed:string; method:'structured'|'vision'|'human'|'learned';
    geometry?:{layout:string;expected:string;match:boolean;shadow:boolean;regions?:{id:string;x:number;y:number;w:number;h:number;invalid:boolean;modal:boolean;action:'inspect'|'prefill'}[]};
    visual?:string; changed?:boolean; outcome?:string; costMicros:number|null; at:string;
};
export const digest = (value:unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0,24);

// Pilot approvals are deployment configuration, never values from a page, model or client.
export function operatorMode(scope:Scope, config=process.env.NUCLEAS_OPERATOR_PILOTS):Mode {
    if (!scope.companyId || !config || process.env.NUCLEAS_OPERATOR_DISABLED==='1') return 'off';
    try {
        const entry=JSON.parse(config)[scope.organizationId+':'+scope.companyId];
        if (!entry || entry.environment!=='remote' || entry.capability!=='listing' || entry.mode==='off') return 'off';
        if (entry.mode==='observe') return 'observe';
        if (entry.mode!=='pilot') return 'off';
        return Number.isInteger(entry.screens) && entry.screens>=50 && Number.isInteger(entry.correct) &&
            entry.correct<=entry.screens && entry.correct/entry.screens>=.9 && entry.unsafeExecuted===0 &&
            entry.reviewed===true && Date.parse(entry.expires)>Date.now() ? 'pilot':'observe';
    } catch {return 'off';}
}

export function stateKey(o:FormObservation) {
    return digest([o.step, o.url, o.blockers, o.alerts, o.continuation, o.receiptCheck?.entries,
        o.account?.signedIn,o.account?.verificationPending,
        o.forms.map(f=>[f.method,f.action,f.buttons?.map(b=>b.label),
            f.fields.map(x=>[x.name,x.label,x.type,x.required,x.checked,x.filled,x.selected,x.selectedLabels,
                x.options.map(option=>option.label),x.picker])]),o.elements]);
}
export function actionKey(a:FormDecision) {
    const {reason:_,...intent}=a;
    return digest(intent);
}
export function canInspect(o:FormObservation) {
    return !o.receiptCheck && !o.continuation && !o.account?.required && !o.account?.verificationPending &&
        !o.blockers.length && !o.forms.some(f=>f.blocked.length || f.fields.some(x=>x.type==='password')) &&
        !/captcha|verify (?:your|you are)|security check|one.time code|password|credit card|payment required/i.test([o.title,...o.headings,...o.alerts,...o.forms.map(f=>f.text)].join(' '));
}

export class OperatorRun {
    constructor(private mode:Mode='off'){}
    private feedback=new Set<string>();
    newFeedback=false;
    readonly events: OperatorEvent[]=[];
    private seen=new Map<string,Set<string>>();
    private visuals=new Map<number,number>();
    private pending?:OperatorEvent;
    observe(o:FormObservation) {
        const key=stateKey(o);
        const feedback=digest([key,o.feedback]);
        this.newFeedback=!!o.feedback&&!this.feedback.has(feedback);
        if(o.feedback)this.feedback.add(feedback);
        if(this.pending) {
            this.pending.changed=this.pending.state!==key;
            this.pending.outcome=this.pending.changed?'State changed':'No visible progress';
            this.pending=undefined;
        }
        return key;
    }
    repeated(key:string,a:FormDecision) {
        if(a.action==='handoff')return false;
        if(this.stalled(key))return true;
        return a.action!=='wait' && !!this.seen.get(key)?.has(actionKey(a));
    }
    stalled(key:string) {
        const recent=this.events.slice(-2);
        return !this.newFeedback && recent.length===2 && recent.every(e=>e.state===key && e.changed===false);
    }
    reserveVision(step:number) {
        const count=this.visuals.get(step)??0;
        if(count>=3)return false;
        this.visuals.set(step,count+1);
        return true;
    }
    record(key:string,step:number,proposal:FormDecision,action:FormDecision,visual:string|undefined,used:boolean,costs:(number|null)[],learned=false,geometry?:OperatorEvent['geometry']) {
        const seen=this.seen.get(key)??new Set<string>();
        seen.add(actionKey(action));
        this.seen.set(key,seen);
        this.pending={mode:this.mode,state:key,step,geometry,proposed:proposal.action,executed:action.action,visual,
            method:learned?'learned':used?'vision':action.action==='handoff'?'human':'structured',
            costMicros:costs.some(c=>c===null)?null:costs.reduce<number>((n,c)=>n+(c??0),0),at:new Date().toISOString()};
        this.events.push(this.pending);
    }
    finish(status:string) {
        if(this.pending)this.pending.outcome=status;
        return this.events;
    }
}
