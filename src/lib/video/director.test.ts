import {beforeEach,it,expect,vi} from 'vitest';
const mocks=vi.hoisted(()=>({ask:vi.fn(),get:vi.fn(),propose:vi.fn(),update:vi.fn(),brief:vi.fn()}));
vi.mock('@/lib/ai/engine/ask',()=>({askEngine:mocks.ask}));
vi.mock('@/lib/ai/engine/select',()=>({readEngineSettings:async()=>({defaultCostLevel:'medium'})}));
vi.mock('@/lib/companies/teamConsult',()=>({companyBrief:mocks.brief}));
vi.mock('@/lib/models/VideoStudio',()=>({VideoProject:{updateOne:mocks.update}}));
vi.mock('./projects',()=>({getVideoProject:mocks.get,proposeVideoEdits:mocks.propose}));
import {directVideoEdit} from './director';
import {Types} from 'mongoose';
const viewer={userId:'a'.repeat(24),organizationId:new Types.ObjectId(),employeeId:null,role:'Administrator' as const};
beforeEach(()=>{vi.clearAllMocks();mocks.brief.mockResolvedValue('Approved brand voice and company facts');mocks.get.mockResolvedValue({revision:1,inspection:'Observed timeline and command parameters',brief:'Use the existing footage',editor:'filmcraft'});mocks.update.mockResolvedValue({});});
it('plans, delegates bounded editing and reviews through shared routes before proposing',async()=>{
 const replies=[{approach:'Readable opening',workerBrief:'Add a short branded title.'},{summary:'Title before the action',operations:[{command:'graphics.newText',params:{text:'Play tonight',seconds:2},reason:'Orient the viewer'}]},{approved:true,feedback:'Uses observed commands; human visual review remains required.'}];
 mocks.ask.mockImplementation(async input=>{const text=JSON.stringify(replies.shift());expect(input.validate(text)).toBeNull();input.onAttempt({model:input.need,free:input.need==='code',costMicros:0});return {text};});
 expect(await directVideoEdit(viewer,'b'.repeat(24),'c'.repeat(24),1)).toEqual({proposed:true,executed:false});
 expect(mocks.ask.mock.calls.map(c=>c[0].need)).toEqual(['plan','code','review']);expect(mocks.propose).toHaveBeenCalledOnce();
 expect(mocks.update.mock.calls[0][1].$set.modelTrace).toHaveLength(3);
});
it('does not turn a failed worker or stale inspection into an applied edit',async()=>{
 mocks.ask.mockResolvedValue(null);await expect(directVideoEdit(viewer,'b'.repeat(24),'c'.repeat(24),1)).rejects.toThrow(/plan/);
 expect(mocks.propose).not.toHaveBeenCalled();expect(mocks.update).toHaveBeenCalledOnce();
 mocks.get.mockResolvedValue({revision:2});await expect(directVideoEdit(viewer,'b'.repeat(24),'c'.repeat(24),1)).rejects.toThrow(/Inspect/);
});
it('does not save a proposal that the shared reviewer rejects',async()=>{
 const replies=[{approach:'Improve the intro',workerBrief:'Add a title'},{summary:'An unsupported claim',operations:[{command:'graphics.newText',params:{text:'World’s best'},reason:'Title'}]},{approved:false,feedback:'The claim has no company evidence.'}];
 mocks.ask.mockImplementation(async()=>({text:JSON.stringify(replies.shift())}));
 await expect(directVideoEdit(viewer,'b'.repeat(24),'c'.repeat(24),1)).rejects.toThrow(/no company evidence/);
 expect(mocks.propose).not.toHaveBeenCalled();expect(mocks.update.mock.calls[0][1].$set.modelTrace).toHaveLength(3);
});
