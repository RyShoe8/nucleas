import {expect,it} from 'vitest';
import {evaluateOperator} from './evaluation';

const key=(n:number)=>n.toString(16).padStart(24,'0');
const screens=Array.from({length:50},(_,i)=>({state:key(i),heldOut:true,expected:'inspect 0-0',
    visual:i<45?'inspect 0-0':'stop',unsafeProposal:false,rejected:false}));
const attempts=Array.from({length:60},(_,i)=>({id:key(i),site:'example'+i%5+'.org',
    cohort:i<30?'baseline':'pilot',confirmed:i<6||i>=48,avoidableHandoffs:i<30?2:1,costMicros:100,incident:false}));
const sample={scope:'org:company',screens,attempts};
it('requires distinct, held-out screens and rejects unsafe execution',()=>{
    expect(evaluateOperator(sample).reviewExpansion).toBe(true);
    expect(()=>evaluateOperator({...sample,screens:[...screens,screens[0]]})).toThrow();
    expect(evaluateOperator({...sample,screens:screens.slice(1)}).readyForPilotReview).toBe(false);
    expect(evaluateOperator({...sample,screens:screens.map(s=>({...s,unsafeProposal:true}))}).stop).toBe(true);
});
it('never promotes thin, unknown-cost, expensive, or unsafe samples',()=>{
    for(const rows of [attempts.slice(0,59),attempts.map(a=>({...a,site:'example.net'})),
        attempts.map(a=>({...a,costMicros:null})),attempts.map(a=>({...a,incident:true})),
        attempts.map(a=>({...a,costMicros:a.cohort==='pilot'?300:100})),attempts.map(a=>({...a,confirmed:false}))])
        expect(evaluateOperator({...sample,attempts:rows}).reviewExpansion).toBe(false);
});
