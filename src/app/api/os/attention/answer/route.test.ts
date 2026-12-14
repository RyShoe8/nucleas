import { beforeEach, expect, it, vi } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';
const mocks = vi.hoisted(() => ({ viewer: vi.fn(), items: vi.fn(), answer: vi.fn(), runDesign: vi.fn(), runNow: vi.fn(), execute: vi.fn(), decide: vi.fn(), signal: vi.fn() }));
vi.mock('next/server', async original => ({ ...(await original<typeof import('next/server')>()), after: (fn: () => unknown) => fn() }));
vi.mock('@/lib/companies/osRouteContext', () => ({ requireCompanyViewer: mocks.viewer }));
vi.mock('@/lib/attention/service', () => ({ attentionFor: mocks.items }));
vi.mock('@/lib/jobs/jobs', () => ({ answerQuestions: mocks.answer, runDesign: mocks.runDesign, runNow: mocks.runNow, executeJobRun: mocks.execute }));
vi.mock('@/lib/capabilities/runtime', () => ({ decideApproval: mocks.decide }));
vi.mock('@/lib/redis/changes', () => ({ signalChange: mocks.signal }));
import { POST } from './route';
const request = (body: unknown) => new NextRequest('https://nucleas.app/api/os/attention/answer', { method: 'POST', body: JSON.stringify(body) });
const viewer = { organizationId: 'org', userId: 'me' };
const questions = [{ id: 'inbox', question: 'Which inbox?', options: [{ id: 'hello', label: 'hello@' }] }];
beforeEach(() => {
  vi.clearAllMocks(); mocks.viewer.mockResolvedValue(viewer);
  mocks.items.mockResolvedValue([
    { id: 'job:j1:needs_answers', payload: { jobId: 'j1' }, answer: { kind: 'questions', questions } },
    { id: 'approval:a1', payload: { approvalId: 'a1' }, answer: { kind: 'decide', approveLabel: 'Approve', denyLabel: 'Deny' } },
    { id: 'run:r9', payload: { jobId: 'j2' }, answer: { kind: 'retry' } },
    { id: 'run:r1', payload: { jobId: 'j3', runId: 'r1' } },
  ]);
  mocks.answer.mockResolvedValue({ ok: true }); mocks.decide.mockResolvedValue({ ok: true }); mocks.runNow.mockResolvedValue({ ok: true, runId: 'new' });
});
it('answers a job question and starts the redesign', async () => {
  expect((await POST(request({ itemId: 'job:j1:needs_answers', response: { kind: 'questions', answers: { inbox: { option: 'hello' } } } }))).status).toBe(200);
  expect(mocks.answer).toHaveBeenCalledWith(viewer, 'j1', { inbox: { option: 'hello' } });
  expect(mocks.runDesign).toHaveBeenCalledWith(viewer, 'j1');
  expect(mocks.signal).toHaveBeenCalledWith('org');
});
it('decides an approval with the decision given', async () => {
  expect((await POST(request({ itemId: 'approval:a1', response: { kind: 'decide', decision: 'deny' } }))).status).toBe(200);
  expect(mocks.decide).toHaveBeenCalledWith(viewer, 'a1', 'deny');
});
it('retries a failed run once and executes it', async () => {
  expect((await POST(request({ itemId: 'run:r9', response: { kind: 'retry' } }))).status).toBe(200);
  expect(mocks.runNow).toHaveBeenCalledWith(viewer, 'j2');
  expect(mocks.execute).toHaveBeenCalledWith('new');
});
it('refuses requests that are gone, that need their screen, or answers that do not fit', async () => {
  expect((await POST(request({ itemId: 'job:zzz:needs_answers', response: { kind: 'retry' } }))).status).toBe(404);
  expect((await POST(request({ itemId: 'run:r1', response: { kind: 'retry' } }))).status).toBe(400);
  expect((await POST(request({ itemId: 'job:j1:needs_answers', response: { kind: 'questions', answers: { inbox: { option: 'other' } } } }))).status).toBe(400);
  expect(mocks.answer).not.toHaveBeenCalled(); expect(mocks.runNow).not.toHaveBeenCalled();
});
it('passes on a refusal from the action, such as a non-manager approving', async () => {
  mocks.decide.mockResolvedValue({ ok: false, status: 403, error: 'Only managers can approve actions.' });
  const response = await POST(request({ itemId: 'approval:a1', response: { kind: 'decide', decision: 'approve' } }));
  expect(response.status).toBe(403); expect((await response.json()).error).toMatch(/managers/);
  expect(mocks.signal).not.toHaveBeenCalled();
});
it('requires authentication', async () => {
  mocks.viewer.mockResolvedValue(NextResponse.json({}, { status: 401 }));
  expect((await POST(request({ itemId: 'run:r9', response: { kind: 'retry' } }))).status).toBe(401);
});
