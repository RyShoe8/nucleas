import { expect,it } from 'vitest';
import {budgetScope,formFailure,decisionBlocker,retryReviewAt} from './decisionRecovery';
import {decisionReservation} from '../ai/control/decisionBudget';
import type {ModelStep} from './modelPath';
it('preserves the first missing option instead of hiding it under the last refusal',()=>{
    const attempts=['Option 14 was not shown','picker unavailable','invalid picker','Timed out','AI budget cannot reserve $2'].map(error=>({error} as ModelStep));
    expect(formFailure(attempts,'deadline')).toMatch(/dropdown.*budget/);
    expect(decisionBlocker(attempts[4].error!)).toBe('budget');
    expect(decisionBlocker('Provider HTTP 429')).toBe('capacity');
    expect(decisionBlocker('Provider HTTP 402')).toBe('credits');
    expect(budgetScope('AI budget cannot reserve $2.00. Project budget.')).toBe('project');
    expect(budgetScope('A paid model did not report its cost.')).toBe('unknown_usage');
});
it('limits delay and observes the job working window',()=>{
    const schedule={kind:'goal' as const,timezone:'America/Chicago',time:'11:00',goal:{quantity:3,period:'week' as const},workWindow:{weekdays:[1,2,3,4,5],start:'11:00',end:'16:00'}};
    const now=new Date('2026-12-25T18:00:00Z');
    expect(retryReviewAt(schedule,0,now)?.toISOString()).toBe('2026-12-25T18:15:00.000Z');
    expect(retryReviewAt(schedule,1,new Date('2026-12-25T21:59:00Z'))?.toISOString().slice(0,10)).toBe('2026-12-28');
    expect(retryReviewAt(schedule,3,now)).toBeNull();
});
it('admits only bounded requests with known prices under $1.81',()=>{
    expect(decisionReservation(16000,2000,2e6,12e6)).toBe(120192);
    expect(decisionReservation(64000,8192,20e6,100e6)).toBeGreaterThan(1810000);
    expect(decisionReservation(64001,2000,1,1)).toBeNull();
    expect(decisionReservation(10,2000,null,1)).toBeNull();
    expect(decisionReservation(10,100,1,1)).toBe(1);
});
