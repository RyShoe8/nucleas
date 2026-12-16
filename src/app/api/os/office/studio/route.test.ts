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
