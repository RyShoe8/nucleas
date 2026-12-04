import { beforeEach, expect, it, vi } from 'vitest';
import { Types } from 'mongoose';
const mocks=vi.hoisted(()=>({rows:vi.fn(),runs:vi.fn()}));
vi.mock('@/lib/models/LinkOpportunity',()=>({LinkOpportunity:{find:()=>({select:()=>({lean:mocks.rows})})}}));
vi.mock('@/lib/models/Job',()=>({JobRun:{find:()=>({select:()=>({lean:mocks.runs})})}}));
import { linkGoalCredit, readGoalProgress } from './goalProgress';
import { linkBuildingDesign } from './templates/linkBuilding';
const now=new Date('2026-12-07T16:00:00Z');
beforeEach(()=>{mocks.rows.mockResolvedValue([]);mocks.runs.mockResolvedValue([]);});
it('credits directories at confirmed submission, not again when verified live',()=>{
  expect(linkGoalCredit({values:{opportunity_type:'Directory'},submittedAt:now,submission:{receipt:{confirmation:'Awaiting moderation'}},history:[{at:new Date('2026-12-08T16:00:00Z'),status:'live',verification:'found'}]})).toEqual(now);
});
it('requires a verified live link for a non-directory source',()=>{
  expect(linkGoalCredit({values:{opportunity_type:'Resource page'},submittedAt:now,submission:{receipt:{confirmation:'Received'}}})).toBeNull();
  expect(linkGoalCredit({values:{opportunity_type:'Resource page'},history:[{at:now,status:'live',verification:'found'}]})).toEqual(now);
});
it('reserves pending capacity at the current pace instead of launching the whole weekly quota',async()=>{
  const design=linkBuildingDesign({projectId:'test',schedule:{kind:'daily',time:'09:00',timezone:'UTC'},recordsPerRun:1,country:'United States',language:'English',exclusions:''});
  design.schedule={kind:'goal',goal:{quantity:5,period:'week'},timezone:'America/Chicago',workWindow:{weekdays:[1,2,3,4,5],start:'10:00',end:'16:00'}};
  mocks.rows.mockResolvedValue([{opportunityUrl:'https://directory.example/add',values:{opportunity_type:'Directory'},status:'approved',history:[],runId:new Types.ObjectId()}]);
  expect(await readGoalProgress(new Types.ObjectId(),design,now)).toMatchObject({completed:0,pending:1,due:1,canStart:false});
  mocks.rows.mockResolvedValue([]);
  expect(await readGoalProgress(new Types.ObjectId(),design,now)).toMatchObject({completed:0,pending:0,due:1,canStart:true});
});
