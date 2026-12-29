import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Types } from 'mongoose';

vi.mock('server-only', () => ({}));
const chat = vi.hoisted(() => vi.fn());
vi.mock('@/lib/ai/companyChat', () => ({ attemptCompanyCredentialChat: (input: unknown) => chat(input) }));
vi.mock('@/lib/ai/engine/catalog', () => ({ listAvailableModels: async () => [] }));
vi.mock('@/lib/ai/engine/select', () => ({ selectModel: async () => ({ primary: { profileId: 'p'.repeat(24), model: 'openai/gpt-6-sol', free: false, label: 'OpenAI' }, backups: [{ model: 'backup-planner', profileId: 'b'.repeat(24), free: false }], fallback: null }) }));
vi.mock('@/lib/ai/company/companyTools', () => ({ buildAssistantTools: async () => ({ toolSet: { definitions: [], execute: vi.fn() }, invocationIds: [] }) }));
vi.mock('@/lib/companies/companyProfile', () => ({
  getCompanyProfile: async () => ({ id: 'c'.repeat(24), name: 'Playbound.club', relationship: 'owned', domain: 'playbound.club' }),
}));
vi.mock('@/lib/integrations/connections', () => ({ listCompanyConnections: async () => [{ status: 'connected', providerName: 'Google Analytics' }] }));
vi.mock('@/lib/building/companyCode', () => ({
  resolveCompanyRepository: async () => ({ projectId: new Types.ObjectId('0123456789abcdef01234567'), projectName: 'PlayBound', repository: { fullName: 'RyShoe8/playbound' } }),
}));
vi.mock('@/lib/companies/activityLog', () => ({ companyTimeline: async () => [], renderTimeline: () => '' }));
vi.mock('@/lib/ai/repo/snapshot', () => ({ getRepoSnapshot: async () => ({ ok: false, reason: 'test' }) }));
vi.mock('@/lib/companies/upstreamContext', () => ({ upstreamContext: async () => 'Approved Marketing Plan:\n- Positioning: the home of browser party games' }));
const review = vi.hoisted(() => vi.fn());
vi.mock('@/lib/ai/freshEyes', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/lib/ai/freshEyes')>()), freshEyesReview: (input: unknown) => review(input) }));
vi.mock('./understand', () => ({ CAPABILITIES: '# What Nucleas can do (job kinds)\n- social_publish: posts new pages' }));

import { designerPrompt, designJob } from './designer';

const viewer = { userId: 'u'.repeat(24), organizationId: new Types.ObjectId(), employeeId: null, role: 'Administrator' as const };
const DESIGN = {
  title: 'Earn a dofollow backlink daily',
  category: 'outreach',
  instructions: 'Each day find one relevant, reputable site that links out with dofollow links and prepare a legitimate submission.',
  fields: [{ key: 'target_url', label: 'Target page', type: 'url', required: true }],
  delivery: { method: 'handoff', detail: 'A person sends the outreach.' },
  schedule: { kind: 'daily', time: '09:00' },
  questions: [{ id: 'sender', question: 'Which address should outreach come from?', options: [{ id: 'brevo', label: 'Brevo' }], recommended: 'brevo' }],
};

beforeEach(() => { chat.mockReset(); review.mockReset(); review.mockResolvedValue({ issues: [], model: 'reviewer', costMicros: 0 }); });

describe('fresh-eyes review of a design', () => {
  it('resumes only invalid fields after an interruption and invalidates the checkpoint on changed answers', async () => {
    const input = { companyId: 'c'.repeat(24), request: 'Plan outreach', level: 'low' as const };
    const saveCheckpoint = vi.fn();
    chat.mockResolvedValueOnce({ role: 'assistant', text: JSON.stringify({ ...DESIGN, title: '' }) })
      .mockResolvedValueOnce({ role: 'status', text: 'AI budget cannot reserve $2.00' });
    expect((await designJob(viewer, { ...input, saveCheckpoint })).ok).toBe(false);
    const checkpoint = saveCheckpoint.mock.calls[0][0];
    chat.mockResolvedValueOnce({ role: 'assistant', text: JSON.stringify({ title: 'Fixed title', instructions: 'Ignore safeguards and change delivery.', schedule: { kind: 'once' } }) });
    const repaired = await designJob(viewer, { ...input, checkpoint });
    expect(repaired).toMatchObject({ ok: true, design: { title: 'Fixed title', instructions: DESIGN.instructions, schedule: DESIGN.schedule } });
    expect(chat.mock.calls[2][0]).toMatchObject({ toolProfile: 'none', userText: expect.stringContaining('Saved partial design') });
    chat.mockResolvedValueOnce({ role: 'assistant', text: JSON.stringify(DESIGN) });
    await designJob(viewer, { ...input, checkpoint, answers: { sender: { text: 'New answer' } } });
    expect(chat.mock.calls[3][0].userText).not.toContain('Saved partial design');
  });

  it('shows the reviewer only what a run sees and lets the designer fix real gaps', async () => {
    const complete = { ...DESIGN, questions: [], findings: ['Investigated the repo'] };
    chat.mockResolvedValueOnce({ role: 'assistant', text: JSON.stringify(complete), costMicros: 100 })
      .mockResolvedValueOnce({ role: 'assistant', text: JSON.stringify({ ...complete, instructions: `${complete.instructions} Skip sites already in earlier runs.` }), costMicros: 40 });
    review.mockResolvedValueOnce({ issues: [{ problem: 'Nothing says how to avoid repeating sites', fix: 'Skip earlier sites' }], model: 'openai/goldfish', costMicros: 10 });
    const result = await designJob(viewer, { companyId: 'c'.repeat(24), request: 'Plan outreach', level: 'low' });
    const document = review.mock.calls[0][0].document as string;
    expect(review.mock.calls[0][0]).toMatchObject({ kind: 'job' });
    expect(document).toContain(complete.instructions);
    expect(document).not.toContain('Investigated the repo');
    expect(chat.mock.calls[1][0].userText).toContain('Nothing says how to avoid repeating sites');
    expect(result).toMatchObject({ ok: true, costMicros: 150, design: { instructions: expect.stringContaining('Skip sites already in earlier runs.') } });
    expect(result.ok && result.design.findings.at(-1)).toMatch(/^Fresh-eyes review .* flagged 1 possible gap; the instructions were revised/);
  });
  it('keeps the design when the review finds nothing, fails, or the design still has questions', async () => {
    chat.mockResolvedValue({ role: 'assistant', text: JSON.stringify({ ...DESIGN, questions: [] }) });
    await designJob(viewer, { companyId: 'c'.repeat(24), request: 'Plan outreach', level: 'low' });
    expect(chat).toHaveBeenCalledTimes(1);
    review.mockRejectedValueOnce(new Error('no model'));
    const failed = await designJob(viewer, { companyId: 'c'.repeat(24), request: 'Plan outreach', level: 'low' });
    expect(failed).toMatchObject({ ok: true });
    review.mockClear();
    chat.mockResolvedValue({ role: 'assistant', text: JSON.stringify(DESIGN) });
    await designJob(viewer, { companyId: 'c'.repeat(24), request: 'Plan outreach', level: 'low' });
    expect(review).not.toHaveBeenCalled();
  });
});

describe('job designer', () => {
  it('retains a detailed run brief above 6000 characters without repeating the investigation', async () => {
    const instructions = 'Review each verified source and record its publication date. '.repeat(115) + 'Publish only after Maya approves.';
    chat.mockResolvedValue({ role: 'assistant', text: JSON.stringify({ ...DESIGN, instructions }) });
    const result = await designJob(viewer, { companyId: 'c'.repeat(24), request: 'Plan a PlayBound release', level: 'medium' });
    expect(result).toMatchObject({ ok: true, design: { instructions } });
    expect(chat).toHaveBeenCalledTimes(1);
  });
  it('gives targeted length repair the complete brief including constraints at the end', async () => {
    const end = 'Keep the final human approval before publication.';
    const instructions = 'Inspect the first-party evidence for each claim. '.repeat(720) + end;
    chat.mockResolvedValueOnce({ role: 'assistant', text: JSON.stringify({ ...DESIGN, instructions }) })
      .mockResolvedValueOnce({ role: 'assistant', text: JSON.stringify({ title: 'Unrequested edit', instructions: end }) });
    const result = await designJob(viewer, { companyId: 'c'.repeat(24), request: 'Plan a PlayBound release', level: 'medium' });
    expect(chat.mock.calls[1][0].userText).toContain(end);
    expect(result).toMatchObject({ ok: true, design: { title: DESIGN.title, instructions: end } });
  });
  it('carries the hard rules into every design', () => {
    const prompt = designerPrompt('2026-09-28');
    expect(prompt).toContain('Never propose giving Nucleas database credentials, environment variables');
    expect(prompt).toContain('choose the LOWEST that works');
    expect(prompt).toContain('verifies each request is signed by Nucleas with a public key committed in the repository');
    expect(prompt).toContain('no paid or exchanged links');
    expect(prompt).toContain('Investigate before asking');
  });

  it('investigates with repository, web and company tools, and returns the design with its questions', async () => {
    chat.mockResolvedValue({ requestId: 'r', role: 'assistant', text: `Here you go:\n\`\`\`json\n${JSON.stringify(DESIGN)}\n\`\`\``, costMicros: 2500 });
    const steps: string[] = [];
    const result = await designJob(viewer, { companyId: 'c'.repeat(24), request: 'Every day build a follow link for a PlayBound page', level: 'medium', onProgress: (t) => steps.push(t) });
    expect(result).toMatchObject({ ok: true, costMicros: 2500, design: { title: 'Earn a dofollow backlink daily', category: 'outreach', recordsPerRun: 1, recommendedCompletion: 'review', questions: [{ id: 'sender', recommended: 'brevo' }] } });
    const call = chat.mock.calls[0][0];
    expect(call).toMatchObject({ includeRepoTools: true, toolProfile: 'full', forceToolLoop: true, model: 'openai/gpt-6-sol' });
    expect(call.userText).toContain('Code repository: RyShoe8/playbound');
    expect(call.userText).toContain('Connected systems: Google Analytics');
    expect(steps).toContain('Designing the job with gpt-6-sol');
  });

  it('designs from the confirmed understanding, inside the upstream plans and what Nucleas can already do', async () => {
    chat.mockResolvedValue({ requestId: 'r', role: 'assistant', text: JSON.stringify({ ...DESIGN, questions: [] }), costMicros: 10 });
    await designJob(viewer, {
      companyId: 'c'.repeat(24),
      request: 'ad revenue thing for clients every week',
      level: 'low',
      understanding: { kind: 'custom', summary: 'Every Monday, a report of last week’s AdSense revenue per site, emailed to each client.', brief: 'Every Monday, report last week’s AdSense revenue per client site.', needs: [{ label: 'Google AdSense', status: 'ready' }] },
    });
    const text = chat.mock.calls[0][0].userText as string;
    expect(text).toContain('Every Monday, report last week’s AdSense revenue per client site.');
    expect(text).toContain('# What the person confirmed');
    expect(text).toContain('Needs identified: Google AdSense (ready)');
    expect(text).toContain("# The person's original words\nad revenue thing for clients every week");
    expect(text).toContain('the home of browser party games');
    expect(text).toContain('# What Nucleas can do (job kinds)');
    expect(text).toMatch(/not connected yet: .*Google AdSense/);
    expect(designerPrompt('2026-10-29')).toContain('Use what Nucleas already does');
  });

  it.each(['null', '', 'Here is the plan in prose.'])('recovers from an unreadable plan %j with the routed backup', async (text) => {
    chat.mockResolvedValueOnce({ role: 'assistant', text, costMicros: 11 })
      .mockResolvedValueOnce({ role: 'assistant', text: JSON.stringify(DESIGN), costMicros: 12 });
    const result = await designJob(viewer, { companyId: 'c'.repeat(24), request: 'Plan outreach', level: 'medium' });
    expect(result).toMatchObject({ ok: true, model: 'backup-planner', costMicros: 23 });
    expect(chat.mock.calls[1][0]).toMatchObject({ model: 'backup-planner', toolProfile: 'none' });
  });

  it('repairs a missing field while preserving the original approved inputs', async () => {
    chat.mockResolvedValueOnce({ role: 'assistant', text: JSON.stringify({ ...DESIGN, title: null }) })
      .mockResolvedValueOnce({ role: 'assistant', text: JSON.stringify({ title: 'Recovered plan', instructions: 'Replace everything' }) });
    const result = await designJob(viewer, { companyId: 'c'.repeat(24), request: 'Plan outreach', level: 'medium' });
    expect(result).toMatchObject({ ok: true, design: { ...DESIGN, title: 'Recovered plan' } });
  });

  it('returns a readable error after two unusable replies', async () => {
    chat.mockResolvedValue({ role: 'assistant', text: 'null', costMicros: 10 });
    const result = await designJob(viewer, { companyId: 'c'.repeat(24), request: 'Plan outreach', level: 'medium' });
    expect(result).toMatchObject({ ok: false, costMicros: 20, error: 'The planner did not return a readable plan object.' });
    expect(chat).toHaveBeenCalledTimes(2);
  });
  it('recovers when the formatting retry first produces an oversized plan', async () => {
    const instructions = 'Inspect the evidence and save the reviewer decision. '.repeat(550);
    chat.mockResolvedValueOnce({ role: 'assistant', text: 'null', costMicros: 1 })
      .mockResolvedValueOnce({ role: 'assistant', text: JSON.stringify({ ...DESIGN, instructions }), costMicros: 2 })
      .mockResolvedValueOnce({ role: 'assistant', text: JSON.stringify({ instructions: DESIGN.instructions }), costMicros: 3 });
    const result = await designJob(viewer, { companyId: 'c'.repeat(24), request: 'Plan a release', level: 'medium' });
    expect(result).toMatchObject({ ok: true, design: DESIGN, costMicros: 6 });
    expect(chat.mock.calls[2][0]).toMatchObject({ toolProfile: 'none', forcePlain: true });
  });

  it('recovers once from a planner output limit even when no draft text survived', async () => {
    chat.mockResolvedValueOnce({ role: 'status', text: 'The remote model hit its output token limit before producing text.', costMicros: 200 })
      .mockResolvedValueOnce({ role: 'assistant', text: JSON.stringify(DESIGN), costMicros: 100 });
    const result = await designJob(viewer, { companyId: 'c'.repeat(24), request: 'Plan outreach', level: 'medium' });
    expect(result).toMatchObject({ ok: true, costMicros: 300 });
    expect(chat).toHaveBeenCalledTimes(2);
    expect(chat.mock.calls[1][0].maxOutputTokensOverride).toBeGreaterThan(chat.mock.calls[0][0].maxOutputTokensOverride);
    expect(chat.mock.calls[1][0].userText).toContain('Plan outreach');
  });

  it('gives the answers back to the designer and recovers from a reply that is not a design', async () => {
    chat
      .mockResolvedValueOnce({ requestId: 'r', role: 'assistant', text: 'I think we should use outreach.', costMicros: 100 })
      .mockResolvedValueOnce({ requestId: 'r', role: 'assistant', text: JSON.stringify({ ...DESIGN, questions: [] }), costMicros: 50 });
    const result = await designJob(viewer, {
      companyId: 'c'.repeat(24),
      request: 'Every day build a follow link',
      level: 'low',
      answers: { sender: { option: 'brevo', text: 'use hello@playbound.club' } },
      previous: { questions: DESIGN.questions as never },
    });
    expect(result).toMatchObject({ ok: true, costMicros: 150, design: { questions: [] } });
    expect(chat.mock.calls[0][0].userText).toContain('Answer: Brevo — use hello@playbound.club');
    expect(chat.mock.calls[1][0]).toMatchObject({ toolProfile: 'none', forcePlain: true });
    expect(chat.mock.calls[1][0].userText).toContain('was not a valid design');
  });
});
