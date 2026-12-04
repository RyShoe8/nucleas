import { beforeEach, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
const mocks = vi.hoisted(() => ({ admin: true, call: vi.fn(), catalog: vi.fn(), receipts: [] as unknown[], runQuery: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/companies/osRouteContext', () => ({ requireCompanyViewer: async () => ({ userId: 'a'.repeat(24), organizationId: 'b'.repeat(24), role: mocks.admin ? 'Administrator' : 'Employee' }) }));
vi.mock('@/lib/models/User', () => ({ default: {findById: () => ({select: () => ({lean: async () => ({isAdmin: false})})})} }));
vi.mock('@/lib/ai/companyChat', () => ({ attemptCompanyCredentialChat: mocks.call }));
vi.mock('@/lib/ai/engine/catalog', () => ({ listAvailableModels: mocks.catalog, listMediaModels: vi.fn() }));
vi.mock('@/lib/models/AiControl', () => ({ AiRun: {findOne: (...args: unknown[]) => {mocks.runQuery(...args); return {select: () => ({lean: async () => ({modelCalls: mocks.receipts})})};}} }));
vi.mock('@/lib/security/rateLimit', () => ({ enforceRateLimit: () => null }));
import { POST } from './route';
const profileId='c'.repeat(24), runId='d'.repeat(24);
const send = (model='claude-test') => POST(new NextRequest('https://nucleas.app/api/os/ai-engine', { method:'POST', body:JSON.stringify({action:'test_model', profileId, model}) }));
beforeEach(() => {
  vi.clearAllMocks(); mocks.admin=true;
  mocks.catalog.mockResolvedValue([{profileId,model:'claude-test',provider:'anthropic'}]);
  mocks.call.mockResolvedValue({role:'assistant',text:'Nucleas connection verified.',runId,costMicros:100});
  mocks.receipts=[{endpointHost:'api.anthropic.com',requestedModel:'claude-test',reportedModel:'claude-test',httpStatus:200,state:'validated'}];
});
it('tests exactly the selected credential without fallback and returns only its scoped receipt',async()=>{
  const response=await send();
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ok:true,modelCalls:mocks.receipts,costMicros:100});
  expect(mocks.call).toHaveBeenCalledWith(expect.objectContaining({modelProfileId:profileId,model:'claude-test',standIn:false,forcePlain:true,includeRepoTools:false,disableLookupAssist:true}));
  expect(mocks.runQuery).toHaveBeenCalledWith(expect.objectContaining({organizationId:'b'.repeat(24)}));
});
it('rejects non-admins and models absent from the enabled credential before spending',async()=>{
  mocks.admin=false; expect((await send()).status).toBe(403);
  mocks.admin=true; expect((await send('unlisted')).status).toBe(400);
  expect(mocks.call).not.toHaveBeenCalled();
});
it('never reports verification for a response without a validated transport receipt',async()=>{
  mocks.receipts=[];
  expect(await (await send()).json()).toMatchObject({ok:false,modelCalls:[]});
});
