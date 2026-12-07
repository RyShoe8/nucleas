import { beforeAll, afterAll, beforeEach, expect, it, vi } from 'vitest';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server-core';
const mocks = vi.hoisted(() => ({ ask: vi.fn(), viewer: vi.fn(), ready: vi.fn() }));
vi.mock('./companyAssistant', () => ({ askAssistant: mocks.ask }));
vi.mock('@/lib/companies/companyProfile', () => ({ loadCompanyViewer: mocks.viewer }));
vi.mock('@/lib/redis/client', () => ({ redisPrefix: () => 'test', redisClient: async () => ({ get: mocks.ready }) }));
import { AssistantRequest, enqueueAssistant, assistantRequest, processAssistantRequest } from './assistantQueue';
import type { CompanyViewer } from '@/lib/companies/companyProfile';
const viewer: CompanyViewer = { userId: 'user-a', organizationId: new mongoose.Types.ObjectId(), employeeId: null, role: 'Administrator' };
let repl: MongoMemoryReplSet;
beforeAll(async () => {
  repl = await MongoMemoryReplSet.create({ replSet: { count: 1, ip: '127.0.0.1' } });
  await mongoose.connect(repl.getUri('assistant_queue')); await AssistantRequest.init();
}, 120000);
afterAll(async () => { await mongoose.disconnect(); await repl?.stop(); });
beforeEach(async () => { await AssistantRequest.deleteMany({}); vi.clearAllMocks(); mocks.ready.mockResolvedValue('ready'); mocks.viewer.mockResolvedValue(viewer); mocks.ask.mockResolvedValue({ ok: true, reply: { turn: { text: 'Finished' } } }); });
it('persists one request per idempotency key and executes it only once', async () => {
  const a = await enqueueAssistant(viewer, { text: 'Investigate' }, 'one');
  const b = await enqueueAssistant(viewer, { text: 'Investigate' }, 'one');
  expect(a).toBe(b);
  await Promise.all([processAssistantRequest(), processAssistantRequest()]);
  expect(mocks.ask).toHaveBeenCalledTimes(1);
  expect(await assistantRequest(viewer, a)).toMatchObject({ status: 'completed', result: { turn: { text: 'Finished' } } });
});
it('keeps results private to the initiating user and organization', async () => {
  const id = await enqueueAssistant(viewer, { text: 'Private' }, 'one');
  expect(await assistantRequest({ ...viewer, userId: 'user-b' }, id)).toBeNull();
  expect(await assistantRequest({ ...viewer, organizationId: new mongoose.Types.ObjectId() }, id)).toBeNull();
});
it('does not impose a maximum age on queued work', async () => {
  const id = await enqueueAssistant(viewer, { text: 'Long work' }, 'one');
  await AssistantRequest.collection.updateOne({ _id: new mongoose.Types.ObjectId(id) }, { $set: { createdAt: new Date(0) } });
  await processAssistantRequest();
  expect((await assistantRequest(viewer, id))?.status).toBe('completed');
});
it('does not replay a request after an interrupted execution', async () => {
  const id = await enqueueAssistant(viewer, { text: 'Work' }, 'one');
  await AssistantRequest.updateOne({ _id: id }, { $set: { status: 'running', heartbeatAt: new Date(0) } });
  await processAssistantRequest();
  expect(mocks.ask).not.toHaveBeenCalled();
  expect((await assistantRequest(viewer, id))?.status).toBe('failed');
});
it('refuses new work without an available worker', async () => {
  mocks.ready.mockResolvedValue(null);
  await expect(enqueueAssistant(viewer, { text: 'Work' }, 'one')).rejects.toThrow('unavailable');
  expect(await AssistantRequest.countDocuments()).toBe(0);
});
it('rechecks permissions before execution', async () => {
  const id = await enqueueAssistant(viewer, { text: 'Work' }, 'one');
  mocks.viewer.mockResolvedValue({ ...viewer, organizationId: 'changed' });
  await processAssistantRequest();
  expect(mocks.ask).not.toHaveBeenCalled();
  expect((await assistantRequest(viewer, id))?.status).toBe('failed');
});
