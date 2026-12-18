import {expect,it,vi} from 'vitest';
import {NextRequest} from 'next/server';
import {GET,POST} from './route';

const mocks=vi.hoisted(()=>({
  room:{findOne:vi.fn(),updateOne:vi.fn(),findOneAndUpdate:vi.fn()},
  viewer:{organizationId:'organization',userId:'bob',role:'User',employeeId:'staff2'},
  exists:vi.fn(),
  query:(rows:unknown[])=>{const q={select:()=>q,sort:()=>q,limit:()=>q,lean:async()=>rows};return q;},
}));
vi.mock('mongoose',()=>({default:{connection:{db:{collection:()=>mocks.room}}}}));
vi.mock('@/lib/companies/osRouteContext',()=>({requireCompanyViewer:async()=>mocks.viewer}));
vi.mock('@/lib/companies/teammates',()=>({orgTeammates:async()=>({})}));
vi.mock('@/lib/models/Employee',()=>({default:{exists:mocks.exists,find:()=>mocks.query([{userId:'bob',name:'Bob Jones',role:'User',email:'hidden'}])}}));
vi.mock('@/lib/models/Client',()=>({default:{find:()=>mocks.query([{_id:'hidden'},{_id:'allowed',assignedToEmployeeIds:['staff2']}])}}));
vi.mock('@/lib/redis/changes',()=>({signalChange:async()=>{}}));
const url='https://nucleas.app/api/os/office/studio';
it('keeps restricted poster slots empty and returns only office fields',async()=>{
  mocks.room.findOne.mockResolvedValue({revision:2,tvOff:true});
  const response=await GET(new NextRequest(url));
  const scene=await response.json();
  expect(mocks.room.findOne).toHaveBeenCalledWith({_id:'organization'});
  expect(scene.slots).toEqual([null,'allowed']);
  expect(scene.people).toEqual([{id:'bob',name:'Bob',role:'User',look:null}]);
  expect(scene.tv).toBe(false);
});
it('assigns pool visits to the authenticated person and refuses competing visits',async()=>{
  const request=()=>new NextRequest(url,{method:'POST',body:JSON.stringify({action:'pool',id:'wrong-user',organizationId:'other'})});
  mocks.exists.mockResolvedValue(true);
  mocks.room.findOneAndUpdate.mockResolvedValue(null);
  expect((await POST(request())).status).toBe(409);
  const [filter,pipeline]=mocks.room.findOneAndUpdate.mock.calls[0];
  expect(filter._id).toBe('organization');
  expect(pipeline[0].$set.pool.id).toBe('h:bob');
});
it('records where a person is looking and refuses unknown places',async()=>{
  const post=(target:unknown)=>POST(new NextRequest(url,{method:'POST',body:JSON.stringify({action:'focus',target})}));
  expect((await post('anywhere')).status).toBe(400);
  const now=Date.now();
  mocks.room.findOneAndUpdate.mockResolvedValue({revision:4,focus:{bob:{to:'mate:content',from:'desk',since:now,seen:now},gone:{to:'team:support',from:'desk',since:now-400000,seen:now-200000}}});
  const response=await post('mate:content');
  expect(response.status).toBe(200);
  const pipeline=mocks.room.findOneAndUpdate.mock.calls.at(-1)![1];
  expect(Object.keys(pipeline[0].$set)).toContain('focus.bob');
  const scene=await response.json();
  expect(scene.focus['h:bob']).toEqual({to:'mate:content',from:'desk',since:now});
  // A person whose page stopped checking in walks back to their desk.
  expect(scene.focus['h:gone']).toEqual({to:'desk',from:'team:support',since:now-200000+180000});
});
