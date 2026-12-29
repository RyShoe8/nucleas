import {afterEach,describe,expect,it,vi} from 'vitest';
import {operatorMode,OperatorRun,stateKey,canInspect} from './controller';
import {listingMetrics} from './metrics';
import type {FormObservation} from '../submissions/formAgent';
import type {PublicSubmissionResult} from '../submissions/publicForm';

const o:FormObservation={step:1,title:'Submit',headings:[],url:'https://example.org/?id=123',forms:[],blockers:[],alerts:[]};
afterEach(()=>vi.unstubAllEnvs());
describe('operator rollout',()=>{
    it('allows a delayed update but stops after two unchanged waits',()=>{
        const run=new OperatorRun(), wait={action:'wait' as const,reason:'settle'};
        const key=run.observe(o);
        for(let i=0;i<2;i++){
            expect(run.repeated(key,wait)).toBe(false);
            run.record(key,1,wait,wait,undefined,false,[]);
            run.observe(o);
        }
        expect(run.repeated(key,wait)).toBe(true);
        expect(run.stalled(run.observe({...o,step:2}))).toBe(false);
    });
    it('scopes pilots and fails closed on invalid, expired or undersized samples',()=>{
        const scope={organizationId:'org',companyId:'a'};
        const config=(extra={})=>JSON.stringify({'org:a':{environment:'remote',capability:'listing',mode:'pilot',reviewed:true,screens:50,correct:45,unsafeExecuted:0,expires:'2100-01-01',...extra}});
        expect(operatorMode(scope,config())).toBe('pilot');
        for(const patch of [{screens:49},{correct:44},{correct:51},{unsafeExecuted:1},{reviewed:false},{expires:'2001-01-01'}])
            expect(operatorMode(scope,config(patch))).toBe('observe');
        expect(operatorMode({...scope,companyId:'b'},config())).toBe('off');
        expect(operatorMode({...scope,organizationId:'other'},config())).toBe('off');
        expect(operatorMode(scope,'malformed')).toBe('off');
        vi.stubEnv('NUCLEAS_OPERATOR_DISABLED','1');
        expect(operatorMode(scope,config())).toBe('off');
    });
    it('does not expose challenge, credential or receipt pages',()=>{
        expect(canInspect(o)).toBe(true);
        for(const page of [{title:'CAPTCHA'},{blockers:['verification']},{title:'Password'},{account:{required:true}},{receiptCheck:{}}])
            expect(canInspect({...o,...page} as FormObservation)).toBe(false);
    });
    it('ignores changed explanations and keeps raw values out of receipts',()=>{
        const run=new OperatorRun(), a={action:'click' as const,element:2,reason:'secret'};
        const key=run.observe(o);
        run.record(key,1,a,a,undefined,false,[0,null]);
        expect(run.repeated(run.observe({...o,feedback:'retry'}),{...a,reason:'try again'})).toBe(true);
        expect(run.repeated(stateKey({...o,step:2}),a)).toBe(false);
        expect(run.events[0]).toMatchObject({changed:false,costMicros:null});
        expect(JSON.stringify(run.events)).not.toMatch(/secret|example.org/);
        expect([1,1,1,1,2].map(i=>run.reserveVision(i))).toEqual([true,true,true,false,true]);
    });
    it('distinguishes manual marks, worker receipts, missing costs and handback time',()=>{
        const part=(at:number,finished:number,receipt:Partial<PublicSubmissionResult>)=>({attemptId:'a',executor:'worker',startedAt:new Date(at),finishedAt:new Date(finished),receipt:{url:o.url,message:'',status:'manual',...receipt} as PublicSubmissionResult});
        const handoff=part(10,20,{handoff:{revision:1,sessionId:'one',expiresAt:''},costMicros:0});
        const final=part(100,105,{status:'submitted',confirmation:'received',costMicros:10});
        const rows=[{jobId:'j',opportunityUrl:o.url,submission:final,history:[{submission:handoff}]},
          {jobId:'j',opportunityUrl:'https://else.example/',submission:part(10,14,{status:'submitted',confirmation:'received'}),history:[]},
          {jobId:'j',opportunityUrl:'https://manual.example/',submittedAt:new Date(16),submission:{state:'submitted'},history:[]}];
        expect(listingMetrics(rows,new Date(0),new Date(110)).get('j')?.after).toMatchObject({
          attempts:2,confirmed:2,manual:1,assisted:1,unattended:1,elapsed:{count:2,p95:15},humanWait:{count:1,median:80},unknown:1,costPerReceipt:null
        });
    });
    it('counts a resumed submission once and never treats an account as a receipt',()=>{
        const part=(stamp:number,receipt:Partial<PublicSubmissionResult>)=>({startedAt:new Date(stamp),attemptId:'one',receipt:{url:o.url,message:'',status:'manual',...receipt} as PublicSubmissionResult});
        const first=part(3,{costMicros:200,handoff:{revision:1,sessionId:'one',expiresAt:''}});
        const done=part(4,{status:'submitted',confirmation:'received',progress:'awaiting_moderation',costMicros:300});
        const rows=[{jobId:'j',opportunityUrl:o.url,submission:done,history:[{submission:first},{submission:first}]},
            {jobId:'j',opportunityUrl:'https://other.example',submission:part(1,{progress:'account_created'}),history:[]}];
        const stats=listingMetrics(rows,new Date(0),new Date(10),new Date(2)).get('j')!;
        expect(stats.after).toMatchObject({attempts:1,confirmed:1,pending:1,assisted:1,costPerReceipt:500,handoffs:1});
        expect(stats.before).toMatchObject({attempts:1,confirmed:0,unknown:1,costPerReceipt:null});
    });
});
