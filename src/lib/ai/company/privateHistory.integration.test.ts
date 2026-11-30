import { beforeAll, afterAll, beforeEach, it, expect, vi } from 'vitest';
import mongoose, { Types } from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server-core';
const orchestrator = vi.hoisted(() => vi.fn());
vi.mock('@/lib/ai/orchestrator/askOrchestrator', () => ({ runAskOrchestrator: orchestrator }));
vi.mock('@/lib/context/resolveCompanyContext', () => ({ resolvePortfolioContext: async () => ({ focused: [], companies: [], sources: [] }), renderContext: () => '' }));
import { listAssistantTurns, askAssistant } from './companyAssistant';
import { CompanyAssistantTurn } from '@/lib/models/CompanyAssistantTurn';
import type { CompanyViewer } from '@/lib/companies/companyProfile';
let db: MongoMemoryServer;
const org = new Types.ObjectId(), person = new Types.ObjectId(), colleague = new Types.ObjectId();
const viewer: CompanyViewer = { organizationId: org, userId: String(person), employeeId: null, role: 'Administrator' };
beforeAll(async () => { db = await MongoMemoryServer.create(); await mongoose.connect(db.getUri('ask_private')); });
afterAll(async () => { await mongoose.disconnect(); await db.stop(); });
beforeEach(async () => {
    await CompanyAssistantTurn.deleteMany({});
    await CompanyAssistantTurn.create([
        { organizationId: org, userId: person, role: 'user', text: 'My private question' },
        { organizationId: org, userId: colleague, role: 'user', text: 'Colleague confidential question', attachments: [{ name: 'secret.txt', kind: 'text', text: 'Colleague private attachment' }] },
        { organizationId: new Types.ObjectId(), userId: person, role: 'user', text: 'Another organization private question' },
    ]);
    orchestrator.mockResolvedValue({ role: 'assistant', text: 'Private answer', invocationIds: [], costMicros: 0, stages: [] });
});
it('admins and employees can only list their own conversation, even in the same company', async () => {
    expect((await listAssistantTurns(viewer)).map(t => t.text)).toEqual(['My private question']);
    expect((await listAssistantTurns({ ...viewer, userId: String(colleague), role: 'User' })).map(t => t.text)).toEqual(['Colleague confidential question']);
});
it('only sends the current user’s prior messages and attachments to the orchestrator and saves replies to that user', async () => {
    expect((await askAssistant(viewer, { text: 'Follow up', level: 'medium' })).ok).toBe(true);
    const input = orchestrator.mock.calls.at(-1)![1];
    expect(input.history).toEqual([{ role: 'user', text: 'My private question' }]);
    const answer = await CompanyAssistantTurn.findOne({ text: 'Private answer' }).lean();
    expect(String(answer!.userId)).toBe(String(person));
    expect((await listAssistantTurns({ ...viewer, userId: String(colleague) })).map(t => t.text)).toEqual(['Colleague confidential question']);
});
