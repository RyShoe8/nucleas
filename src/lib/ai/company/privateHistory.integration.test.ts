import { beforeAll, afterAll, beforeEach, it, expect, vi } from 'vitest';
import mongoose, { Types } from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server-core';
const orchestrator = vi.hoisted(() => vi.fn());
const assignments = vi.hoisted(() => vi.fn());
const scope = vi.hoisted(() => ({ companyId: 'c'.repeat(24) }));
vi.mock('@/lib/companies/teamAssignments', () => ({ companyAssignments: assignments }));
vi.mock('@/lib/ai/orchestrator/askOrchestrator', () => ({ runAskOrchestrator: orchestrator }));
vi.mock('@/lib/context/resolveCompanyContext', () => ({ resolvePortfolioContext: async () => ({ focused: [scope.companyId], companies: [{ id: scope.companyId, name: 'Fixture company' }], sources: [] }), renderContext: () => '' }));
import { listAssistantTurns, askAssistant } from './companyAssistant';
import { CompanyAssistantTurn } from '@/lib/models/CompanyAssistantTurn';
import type { CompanyViewer } from '@/lib/companies/companyProfile';
let db: MongoMemoryServer;
const org = new Types.ObjectId(), person = new Types.ObjectId(), colleague = new Types.ObjectId();
const viewer: CompanyViewer = { organizationId: org, userId: String(person), employeeId: null, role: 'Administrator' };
beforeAll(async () => { db = await MongoMemoryServer.create(); await mongoose.connect(db.getUri('ask_private')); });
afterAll(async () => { await mongoose.disconnect(); await db.stop(); });
beforeEach(async () => {
    orchestrator.mockClear();
    assignments.mockReset();
    assignments.mockResolvedValue([{ id: 'a'.repeat(24), role: 'marketing', active: true, displayName: 'Finn', specialty: 'Search', remit: 'Write useful reviews', lessons: 'Use first-party evidence' }]);
    await CompanyAssistantTurn.deleteMany({});
    await CompanyAssistantTurn.create([
        { organizationId: org, userId: person, role: 'user', text: 'My private question' },
        { organizationId: org, userId: colleague, role: 'user', text: 'Colleague confidential question', attachments: [{ name: 'secret.txt', kind: 'text', text: 'Colleague private attachment' }] },
        { organizationId: new Types.ObjectId(), userId: person, role: 'user', text: 'Another organization private question' },
    ]);
    orchestrator.mockResolvedValue({ role: 'assistant', text: 'Private answer', invocationIds: [], costMicros: 0, stages: [] });
});
it('validates invitations against the selected company and separates private meeting context from ordinary Ask', async () => {
    const meeting = { participants: ['a'.repeat(24)] };
    await CompanyAssistantTurn.create([
        { organizationId: org, userId: person, role: 'user', text: 'My previous meeting', meetingCompanyId: scope.companyId },
        { organizationId: org, userId: colleague, role: 'user', text: 'Colleague meeting', meetingCompanyId: scope.companyId },
        { organizationId: org, userId: person, role: 'user', text: 'Other company meeting', meetingCompanyId: new Types.ObjectId() },
    ]);
    expect((await askAssistant(viewer, { text: 'Discuss our plan', focusCompanyId: scope.companyId, meeting, level: 'low' })).ok).toBe(true);
    const input = orchestrator.mock.calls.at(-1)![1];
    expect(input.history).toEqual([{ role: 'user', text: 'My previous meeting' }]);
    expect(input.meeting.participants[0]).toMatchObject({ id: 'a'.repeat(24), name: 'Finn', lessons: 'Use first-party evidence' });
    const saved = await CompanyAssistantTurn.findOne({ text: 'Private answer' }).lean();
    expect(String(saved!.meetingCompanyId)).toBe(scope.companyId);
    await askAssistant(viewer, { text: 'Normal Ask follow up', level: 'low' });
    expect(orchestrator.mock.calls.at(-1)![1].history).toEqual([{ role: 'user', text: 'My private question' }]);
    orchestrator.mockClear();
    for (const request of [
        { focusCompanyId: 'd'.repeat(24), meeting },
        { focusCompanyId: scope.companyId, meeting: { participants: ['b'.repeat(24)] } },
        { focusCompanyId: scope.companyId, meeting: { participants: ['a'.repeat(24), 'a'.repeat(24)] } },
    ]) expect((await askAssistant(viewer, { text: 'Discuss', level: 'low', ...request })).ok).toBe(false);
    assignments.mockResolvedValue([{ id: 'a'.repeat(24), active: false }]);
    expect((await askAssistant(viewer, { text: 'Discuss', level: 'low', focusCompanyId: scope.companyId, meeting })).ok).toBe(false);
    expect(orchestrator).not.toHaveBeenCalled();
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

it('starts an explicit Fix It diagnosis without unrelated previous conversation', async () => {
    const text='Diagnose and fix this Nucleas work error.\n\nDiagnostic context (long fields may be shortened):\n'+JSON.stringify({company:{id:scope.companyId},work:{id:'d'.repeat(24)}});
    expect((await askAssistant(viewer,{text,level:'low'})).ok).toBe(true);
    expect(orchestrator.mock.calls.at(-1)![1].history).toEqual([]);
    expect(await CompanyAssistantTurn.exists({organizationId:org,userId:person,text:'My private question'})).toBeTruthy();
});
