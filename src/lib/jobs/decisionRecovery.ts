import type { JobSchedule } from './schema';
import { insideWorkWindow, nextScheduledAt } from './schedule';
import type {ModelStep} from './modelPath';

export type DecisionBlocker='budget'|'credits'|'capacity'|'deadline'|'invalid_choice'|'unsupported_control'|'format'|'human_check'|'unconfirmed_write'|'other';
export function budgetScope(error:string) {
    if(/paid model did not report its cost|unknown usage/i.test(error))return 'unknown_usage';
    if(/this piece of work/i.test(error))return 'work';
    if(/project budget/i.test(error))return 'project';
    if(/organization budget/i.test(error))return 'organization';
    return 'unavailable';
}

export function decisionBlocker(error:string):DecisionBlocker {
    if (/cannot reserve|budget_exhausted|budget admission|AI admission failed|budget scope is unavailable/i.test(error))return 'budget';
    if (/HTTP 402|prepayment credits|out of credits|insufficient credits/i.test(error))return 'credits';
    if (/unsupported control|control.*not (?:available|supported)|cannot reach (?:this )?control/i.test(error))return 'unsupported_control';
    if (/native options|not (?:shown|observed)|picker|option index|no unique option/i.test(error))return 'invalid_choice';
    if (/rate.limit|provider.*unavailable|\b(?:429|502|503)\b/i.test(error))return 'capacity';
    if (/timed out|time remains|time limit|time budget/i.test(error))return 'deadline';
    if (/invalid (?:fields|action)|expected object|format|json/i.test(error))return 'format';
    if (/captcha|security check|consent/i.test(error))return 'human_check';
    if (/not confirmed|uncertain|may have received/i.test(error))return 'unconfirmed_write';
    return 'other';
}
export function formFailure(attempts:ModelStep[],fallback:string) {
    const failed=attempts.filter(a=>a.error);
    const first=failed[0]?.error;
    if(!first)return fallback;
    const causes=failed.map(a=>decisionBlocker(a.error!));
    if(causes.includes('budget') || causes[0]==='invalid_choice') {
        const detail=causes[0]==='invalid_choice'?'The form needs a valid choice from the current dropdown.':
            causes[0]==='deadline'?'The form planner timed out.':causes[0]==='budget'?'':'The first form decision was invalid.';
        const budget=causes.includes('budget')?'The remaining AI budget could not cover another paid decision.':'';
        return ['Automation paused.',detail,budget,'No further action was taken.'].filter(Boolean).join(' ');
    }
    return fallback;
}
export function retryReviewAt(schedule:JobSchedule,count:number,now=new Date()):Date|null{
    if(count>=3)return null;
    const retry=new Date(now.getTime()+[15,60,180][count]*60_000);
    if(insideWorkWindow(schedule,retry))return retry;
    return nextScheduledAt(schedule,retry);
}
