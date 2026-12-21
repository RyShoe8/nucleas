import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import mongoose, { Types } from 'mongoose';
import { GatewayError } from '@nucleas/ai-core/gateway';
import * as catalog from '@/lib/ai/engine/catalog';
import * as selection from '@/lib/ai/engine/select';
import * as health from '@/lib/ai/engine/health';
import * as itemCap from '@/lib/ai/control/itemCap';

const runId = new Types.ObjectId();

const mocks = vi.hoisted(() => ({
  gatewayFromProfile: vi.fn(),
  getPolicy: vi.fn(),
  transaction: vi.fn(),
  toolLoop: vi.fn(),
  invokeModel: vi.fn(),
  settle: vi.fn(),
  decrementFree: vi.fn(),
  reserveBudget: vi.fn(),
  findLock: vi.fn(),
  updateLock: vi.fn(),
  deleteLock: vi.fn(),
  createRun: vi.fn(),
  updateRun: vi.fn(),
  findUpdateRun: vi.fn(),
  createEvent: vi.fn(),
  findBudget: vi.fn(),
  webSearch: vi.fn(),
  imageSearch: vi.fn(),
  repoAssist: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('@/lib/ai/rolePipeline/profiles', () => ({ gatewayFromModelProfile: mocks.gatewayFromProfile }));
vi.mock('@/lib/ai/control/config', () => ({ getPipelineInferencePolicy: mocks.getPolicy }));
vi.mock('@/lib/ai/control/transaction', () => ({ aiTransaction: mocks.transaction }));
vi.mock('@/lib/ai/control/budgets', () => ({
  reserveRunBudget: mocks.reserveBudget,
  settleRunBudget: mocks.settle,
}));
vi.mock('@/lib/ai/control/freePool', () => ({ decrementFreePoolRemaining: mocks.decrementFree }));
vi.mock('@/lib/ai/control/dispatchLimits', () => ({
  DISPATCH_USAGE_ID: 'dispatch',
}));
vi.mock('@/lib/ai/tools/runToolLoop', () => ({ runIdeToolLoop: mocks.toolLoop }));
vi.mock('@/lib/ai/tools/webSearch', () => ({
  webSearch: mocks.webSearch,
  imageSearch: mocks.imageSearch,
}));
vi.mock('@/lib/ai/tools/serverRepoAssist', () => ({
  gatherRepoAssistContext: mocks.repoAssist,
  formatRepoAssistContext: (result: { contextBlock: string }) => result.contextBlock,
}));
vi.mock('@nucleas/ai-core/gateway', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@nucleas/ai-core/gateway')>();
  return { ...actual, invokeModel: mocks.invokeModel };
});
vi.mock('@/lib/models/AiControl', () => ({
  AiBudget: { findOneAndUpdate: (...args: unknown[]) => mocks.findBudget(...args) },
  AiDispatchWaiter: {
    create: async () => ({ _id: 'ticket' }),
    find: () => ({ select: () => ({ lean: async () => [{ _id: 'ticket', company: 'fixture', queuedAt: new Date() }] }) }),
    deleteOne: async () => ({ deletedCount: 1 }),
  },
  AiDispatchLock: {
    findById: (...args: unknown[]) => mocks.findLock(...args),
    updateOne: (...args: unknown[]) => mocks.updateLock(...args),
    deleteOne: (...args: unknown[]) => mocks.deleteLock(...args),
  },
  AiRun: {
    create: (...args: unknown[]) => mocks.createRun(...args),
    updateOne: (...args: unknown[]) => mocks.updateRun(...args),
    findOneAndUpdate: (...args: unknown[]) => mocks.findUpdateRun(...args),
  },
  AiRunEvent: { create: (...args: unknown[]) => mocks.createEvent(...args) },
}));

import { AiModelCheck } from '@/lib/ai/engine/checkResults';
import { jsonFormatFor, attemptCompanyCredentialChat } from '@/lib/ai/companyChat';

describe('paid account stand-ins', () => {
  const input = {
    systemPrompt: 'Plan research', organizationId: 'org', projectId: new Types.ObjectId(),
    userId: 'a'.repeat(24), userText: 'Choose search methods', priorTurns: [],
    modelProfileId: 'b'.repeat(24), model: 'models/gemini-4-carbon',
    includeRepoTools: false, includeImageTool: false, forcePlain: true, stopOnUpstreamFailure: true,
    standIn: { need: 'plan' as const, level: 'medium' as const },
  };
  const candidate = (model: string, profileId: string, intelligence: number, price = 4): catalog.AvailableModel => ({
    profileId, model, profileLabel: profileId, provider: 'openrouter', label: model,
    free: false, strengths: ['reasoning', 'chat'], flagship: false, contextTokens: 64000,
    autoEligible: true, blendedPricePer1M: price,
    benchmark: { source: model, intelligence, coding: null, math: null },
  });
  const refusal = () => new GatewayError('unavailable', { kind: 'http', httpStatus: 402, providerMessage: 'Prepayment credits depleted' });
  beforeEach(() => {
    Object.defineProperty(mongoose.connection, 'readyState', { configurable: true, value: 1 });
    vi.spyOn(health, 'recordModelFailure').mockResolvedValue(undefined);
    vi.spyOn(health, 'recordModelSuccess').mockResolvedValue(undefined);
    vi.spyOn(catalog, 'contextWindowFor').mockResolvedValue(64000);
    vi.spyOn(catalog, 'priceTokens').mockResolvedValue(10);
    vi.spyOn(catalog, 'listAvailableModels').mockResolvedValue([
      candidate('too-expensive', 'c'.repeat(24), 99, 8),
      candidate('affordable-planner', 'd'.repeat(24), 80),
    ]);
    vi.spyOn(selection, 'readEngineSettings').mockResolvedValue({ defaultCostLevel: 'high', priceCeilings: selection.DEFAULT_PRICE_CEILINGS, overrides: {} });
    mocks.gatewayFromProfile.mockImplementation(async (_id: string, model: string) => ({
      gateway: { endpoint: 'https://provider.example/v1/chat/completions', bearerToken: 'test-only', model, protocol: 'openai-chat' },
      profile: { provider: 'openrouter', tier: 'paid', label: 'Provider' },
    }));
    mocks.invokeModel.mockReset().mockRejectedValueOnce(refusal()).mockResolvedValue({ content: 'Usable research plan', inputTokens: 3, outputTokens: 4, latencyMs: 1 });
  });
  afterEach(() => {
    Reflect.deleteProperty(mongoose.connection, 'readyState');
    vi.restoreAllMocks();
  });

  it('recovers when health filtering removed the original model, within the job ceiling', async () => {
    const turn = await attemptCompanyCredentialChat(input);
    expect(turn).toMatchObject({ role: 'assistant', model: 'affordable-planner', standInFor: input.model });
    expect(mocks.invokeModel.mock.calls.map(call => call[0].model)).toEqual([input.model, 'affordable-planner']);
  });

  it('recovers a paid timeout on another credential and keeps unknown usage honest', async () => {
    mocks.invokeModel.mockReset().mockRejectedValueOnce(new GatewayError('unavailable', { kind: 'timeout' }))
      .mockResolvedValue({ content: 'Recovered answer', inputTokens: 3, outputTokens: 4, latencyMs: 1 });
    const onProgress = vi.fn();
    const turn = await attemptCompanyCredentialChat({ ...input, onProgress });
    expect(turn).toMatchObject({ role: 'assistant', model: 'affordable-planner', standInFor: input.model, costMicros: null });
    expect(mocks.invokeModel.mock.calls.map(call => call[0].model)).toEqual([input.model, 'affordable-planner']);
    expect(onProgress).toHaveBeenCalledWith(expect.stringContaining('Trying affordable-planner'));
  });

  it('holds a checked model to the requested format, and drops it when the host refuses', async () => {
    const supports = vi.spyOn(AiModelCheck, 'findOne').mockReturnValue({ select: () => ({ lean: async () => ({ supports: { jsonSchema: true, jsonObject: true } }) }) } as never);
    const schema = { type: 'object' };
    mocks.invokeModel.mockReset().mockRejectedValueOnce(new GatewayError('unavailable', { kind: 'http', httpStatus: 400, providerMessage: 'response_format is not supported' }))
      .mockResolvedValue({ content: '{}', inputTokens: 3, outputTokens: 4, latencyMs: 1 });
    const turn = await attemptCompanyCredentialChat({ ...input, forcePlain: true, toolProfile: 'none', jsonOutput: { schema } });
    expect(turn).toMatchObject({ role: 'assistant', text: '{}' });
    expect(mocks.invokeModel.mock.calls.map(call => call[1].responseFormat)).toEqual([{ type: 'json_schema', name: 'result', schema }, undefined]);
    supports.mockReturnValue({ select: () => ({ lean: async () => null }) } as never);
    expect(await jsonFormatFor('a'.repeat(24), 'never-checked', schema)).toBeUndefined();
  });

  it('bounds timeout recovery to one replacement', async () => {
    mocks.invokeModel.mockReset().mockRejectedValue(new GatewayError('unavailable', { kind: 'timeout' }));
    const turn = await attemptCompanyCredentialChat(input);
    expect(turn.role).toBe('status');
    expect(mocks.invokeModel).toHaveBeenCalledTimes(2);
    expect(turn.text).toContain('Nucleas also tried affordable-planner');
  });

  it.each([false,true])('hands a free capacity refusal to Rogly without paying (research=%s)',async research=>{
    const rogly={...candidate('google/gemma-4-12B-it-qat-w4a16-ct','e'.repeat(24),60),provider:'rogly',free:true,blendedPricePer1M:0};
    vi.mocked(catalog.listAvailableModels).mockResolvedValue([candidate('paid-best','f'.repeat(24),99),rogly]);
    mocks.gatewayFromProfile.mockImplementation(async (id:string,model:string)=>({
      gateway:{endpoint:'https://provider.example/v1/chat/completions',bearerToken:'test-only',model,protocol:'openai-chat'},
      profile:{provider:id===input.modelProfileId?'orcarouter':'rogly',tier:'local_remote',label:'Free provider'},
    }));
    const limited=new GatewayError('rate_limit',{kind:'http',httpStatus:429,providerMessage:'Free model capacity is limited right now.',retryAfterSeconds:37});
    mocks.invokeModel.mockReset().mockRejectedValueOnce(limited).mockResolvedValue({content:'Recovered research',inputTokens:3,outputTokens:4,latencyMs:1});
    if(research){
      mocks.toolLoop.mockReset().mockImplementationOnce(async options=>{options.onToolCall('web_fetch','{}');throw limited;})
        .mockResolvedValue({content:'Recovered research',inputTokens:3,outputTokens:4,latencyMs:1,toolCallsMade:['web_fetch'],artifacts:[]});
    }
    const turn=await attemptCompanyCredentialChat({...input,model:'tencent/hy4-preview-free',standIn:{need:'research',level:'free'},...(research?{forcePlain:false,forceToolLoop:true}:{})});
    expect(turn).toMatchObject({role:'assistant',model:rogly.model,standInFor:'tencent/hy4-preview-free',noProviderFee:true});
    expect(mocks.gatewayFromProfile.mock.calls.map(call=>call[1])).toEqual(['tencent/hy4-preview-free',rogly.model]);
    expect(health.recordModelFailure).toHaveBeenCalledWith(expect.objectContaining({provider:'orcarouter',httpStatus:429,retryAfterSeconds:37}));
  });

  it('continues planning on direct OpenAI after OpenRouter refuses credits following a company lookup', async () => {
    const id = 'd'.repeat(24);
    const name = 'direct-planner';
    vi.mocked(catalog.listAvailableModels).mockResolvedValue([
      candidate('over-ceiling', 'c'.repeat(24), 99, 80),
      { ...candidate(name, id, 80), provider: 'openai', benchmark: null },
    ]);
    mocks.gatewayFromProfile.mockImplementation(async (profileId: string, model: string) => {
      const provider = profileId === id ? 'openai' : 'openrouter';
      return { gateway: { endpoint: provider === 'openai' ? 'https://api.openai.com/v1/chat/completions' : 'https://openrouter.ai/api/v1/chat/completions',
        bearerToken: 'fixture', model, protocol: 'openai-chat' }, profile: { provider, tier: 'paid' } };
    });
    mocks.toolLoop.mockReset().mockImplementationOnce(async options => {
      options.onToolCall('company_metrics', '{}');
      throw Object.assign(new GatewayError('unavailable', { kind: 'http', httpStatus: 402,
        providerMessage: 'This request would exceed your available credits given your current in-flight requests.' }),
        { usage: { inputTokens: 3, outputTokens: 4 } });
    }).mockResolvedValueOnce({ content: 'Recovered plan', inputTokens: 4, outputTokens: 6, toolCallsMade: [], artifacts: [] });
    const turn = await attemptCompanyCredentialChat({ ...input, forcePlain: false, forceToolLoop: true, extraTools: {
      definitions: [{ type: 'function', function: { name: 'company_metrics', description: 'Read metrics', parameters: { type: 'object', properties: {} } } }],
      replayableReads: ['company_metrics'], execute: vi.fn(),
    } });
    expect(turn).toMatchObject({ role: 'assistant', model: name, text: 'Recovered plan', costMicros: 20 });
    expect(mocks.gatewayFromProfile.mock.calls.map(call => call[0])).toEqual([input.modelProfileId, id]);
  });

  it('does not replay a tool action after a timeout', async () => {
    mocks.toolLoop.mockImplementationOnce(async (options) => {
      options.onToolCall('publish_post', '{}');
      throw new GatewayError('unavailable', { kind: 'timeout' });
    });
    const turn = await attemptCompanyCredentialChat({ ...input, forcePlain: false, forceToolLoop: true });
    expect(turn.role).toBe('status');
    expect(turn.toolsUsed).toContain('publish_post');
    expect(mocks.toolLoop).toHaveBeenCalledTimes(1);
    expect(mocks.invokeModel).not.toHaveBeenCalled();
  });

  it('applies human-reviewed task scores before choosing a paid replacement', async () => {
    const failed = candidate('failed-content-review', 'c'.repeat(24), 99);
    failed.contentScores = [{ need: 'review', score: 0.4, cases: 3, reviewedAt: new Date().toISOString() }];
    vi.mocked(catalog.listAvailableModels).mockResolvedValue([failed, candidate('reliable-reviewer', 'd'.repeat(24), 70)]);
    const enrich = vi.spyOn(selection, 'withContentScores').mockImplementation(async (_org, models) => models);
    const turn = await attemptCompanyCredentialChat({ ...input, standIn: { need: 'review', level: 'medium' } });
    expect(enrich).toHaveBeenCalledWith(input.organizationId, expect.any(Array), 'review');
    expect(turn).toMatchObject({ role: 'assistant', model: 'reliable-reviewer' });
    expect(mocks.invokeModel.mock.calls.map(call => call[0].model)).toEqual([input.model, 'reliable-reviewer']);
  });

  it('tries distinct credentials instead of exhausting backup slots on one empty account', async () => {
    vi.mocked(catalog.listAvailableModels).mockResolvedValue([
      ...[90, 89, 88].map(score => candidate(`empty-${score}`, 'c'.repeat(24), score)),
      candidate('healthy-same-provider', 'd'.repeat(24), 80),
    ]);
    mocks.invokeModel.mockReset().mockRejectedValueOnce(refusal()).mockRejectedValueOnce(refusal()).mockResolvedValue({ content: 'Plan', inputTokens: 1, outputTokens: 1, latencyMs: 1 });
    const turn = await attemptCompanyCredentialChat(input);
    expect(turn).toMatchObject({ role: 'assistant', model: 'healthy-same-provider' });
    expect(mocks.invokeModel.mock.calls.map(call => call[0].model)).toEqual([input.model, 'empty-90', 'healthy-same-provider']);
  });

  it.each(['free-level', 'free-credential', 'disabled', 'cancelled'] as const)('does not pay for a stand-in when %s', async scenario => {
    if (scenario === 'free-credential') mocks.gatewayFromProfile.mockResolvedValue({
      gateway: { endpoint: 'https://rogly.example/v1/chat/completions', bearerToken: 'test-only', model: 'local', protocol: 'openai-chat' },
      profile: { provider: 'custom', tier: 'local_remote' },
    });
    const turn = await attemptCompanyCredentialChat({ ...input,
      ...(scenario === 'free-level' ? { standIn: { need: 'plan', level: 'free' } } : {}),
      ...(scenario === 'disabled' ? { standIn: false } : {}),
      ...(scenario === 'cancelled' ? { signal: AbortSignal.abort() } : {}),
    });
    expect(turn.role).toBe('status');
    expect(mocks.invokeModel).toHaveBeenCalledTimes(scenario === 'cancelled' ? 0 : 1);
  });

  it('stops on the job spending cap instead of treating it as another provider billing failure', async () => {
    vi.spyOn(itemCap, 'itemCapRefusal').mockResolvedValueOnce(null).mockResolvedValue('Monthly quota exceeded; budget exhausted.');
    const turn = await attemptCompanyCredentialChat(input);
    expect(turn.failureCategory).toBe('budget_exhausted');
    expect(mocks.gatewayFromProfile).toHaveBeenCalledTimes(2);
    expect(mocks.invokeModel).toHaveBeenCalledTimes(1);
  });

  it('reaches a funded account after more than three rejected credentials', async () => {
    vi.mocked(catalog.listAvailableModels).mockResolvedValue([90, 89, 88, 87].map((score, index) => candidate(`provider-${score}`, String(index + 1).repeat(24), score)));
    mocks.invokeModel.mockReset().mockRejectedValueOnce(refusal()).mockRejectedValueOnce(refusal()).mockRejectedValueOnce(refusal()).mockRejectedValueOnce(refusal())
      .mockResolvedValue({ content: 'Funded account answered', inputTokens: 3, outputTokens: 4, latencyMs: 1 });
    const turn = await attemptCompanyCredentialChat(input);
    expect(turn).toMatchObject({ role: 'assistant', model: 'provider-87', text: 'Funded account answered' });
    expect(mocks.invokeModel).toHaveBeenCalledTimes(5);
  });

  it('checks every eligible replacement account and reports attempted models', async () => {
    vi.mocked(catalog.listAvailableModels).mockResolvedValue([90, 89, 88, 87].map((score, index) => candidate(`empty-${score}`, String(index + 1).repeat(24), score)));
    mocks.invokeModel.mockReset().mockRejectedValue(refusal());
    const turn = await attemptCompanyCredentialChat(input);
    expect(mocks.invokeModel).toHaveBeenCalledTimes(5);
    expect(turn.text).toContain('empty-90, empty-89, empty-88, empty-87');
  });
});

describe('Direct local gateway diagnostics and project context', () => {
  it.each([
    ['credentials', 401], ['rate_limit', 429], ['unavailable', 400], ['unavailable', 503],
  ] as const)('preserves %s HTTP %i rather than inventing a web-search failure', async (code, httpStatus) => {
    mocks.toolLoop.mockRejectedValue(new GatewayError(code, { kind: 'http', httpStatus }));
    mocks.invokeModel.mockRejectedValue(new GatewayError(code, { kind: 'http', httpStatus }));
    const turn = await attemptCompanyCredentialChat({
      systemPrompt: 'Assistant', organizationId: 'org', projectId: new Types.ObjectId(),
      userId: 'a'.repeat(24), userText: 'What feature could PlayBound add?',
      priorTurns: [], modelProfileId: 'b'.repeat(24), model: 'qwen3-vl-8b-thinking-fp8',
      includeRepoTools: true,
    });
    expect(turn.failureCategory).toBe(code);
    expect(turn.debugHint).toContain('kind=http');
    expect(turn.debugHint).toContain('httpStatus=' + httpStatus);
    expect(turn.text).not.toContain('web search could not ground');
    expect(mocks.webSearch).not.toHaveBeenCalled();
  });

  it('rebudgets a plain request immediately after a 9216-token deployment rejection', async () => {
    mocks.invokeModel.mockRejectedValueOnce(new GatewayError('unavailable', {
      kind: 'http', httpStatus: 400,
      providerMessage: "This model's maximum context length is 9216 tokens. However, you requested 4000 output tokens.",
    })).mockResolvedValueOnce({ content: 'A compact persona', inputTokens: 100, outputTokens: 50, latencyMs: 1 });
    const turn = await attemptCompanyCredentialChat({
      systemPrompt: 'Generate a persona.', organizationId: 'org', projectId: new Types.ObjectId(),
      userId: 'a'.repeat(24), userText: 'Brand samples '.repeat(3000), priorTurns: [],
      modelProfileId: 'b'.repeat(24), model: 'local', includeRepoTools: false,
      forcePlain: true, toolProfile: 'none', maxOutputTokensOverride: 6000,
    });
    expect(turn.role).toBe('assistant');
    expect(mocks.invokeModel).toHaveBeenCalledTimes(2);
    const retry = mocks.invokeModel.mock.calls[1][1];
    expect(retry.maxOutputTokens).toBeLessThanOrEqual(1800);
    expect(retry.messages.reduce((sum: number, m: { content: string }) => sum + m.content.length, 0)).toBeLessThanOrEqual(12000);
  });

  it('shows the sanitized local provider reason and identifies a context-window rejection', async () => {
    const failure = new GatewayError('unavailable', {
      kind: 'http',
      httpStatus: 500,
      providerMessage: 'Input exceeds maximum context length for this deployment',
    });
    mocks.toolLoop.mockRejectedValue(failure);
    mocks.invokeModel.mockRejectedValue(failure);
    const turn = await attemptCompanyCredentialChat({
      systemPrompt: 'Assistant', organizationId: 'org', projectId: new Types.ObjectId(),
      userId: 'a'.repeat(24), userText: 'Plan the change', priorTurns: [],
      modelProfileId: 'b'.repeat(24), model: 'rogly/model', includeRepoTools: true,
      stopOnUpstreamFailure: true,
    });

    expect(turn.text).toContain('exceeded that deployment’s context window');
    expect(turn.text).toContain('Model provider returned HTTP 500: Input exceeds maximum context length');
  });

  it('grounds a named-project feature question in repository context before asking the local model', async () => {
    mocks.repoAssist.mockResolvedValue({ contextBlock: 'Verified repository evidence', toolsUsed: ['repo_tree', 'repo_read'] });
    mocks.invokeModel.mockResolvedValue({ content: 'A grounded suggestion', inputTokens: 3, outputTokens: 4, latencyMs: 5 });
    const turn = await attemptCompanyCredentialChat({
      systemPrompt: 'Assistant', organizationId: 'org', projectId: new Types.ObjectId(),
      userId: 'a'.repeat(24), userText: 'What is the biggest missing feature that PlayBound could add to enhance it for users?',
      projectName: 'Playbound.club', priorTurns: [], modelProfileId: 'b'.repeat(24),
      model: 'qwen3-vl-8b-thinking-fp8', includeRepoTools: true,
    });
    expect(turn.role).toBe('assistant');
    expect(turn.toolsUsed).toEqual(['repo_tree', 'repo_read']);
    expect(mocks.repoAssist).toHaveBeenCalledTimes(1);
    expect(mocks.webSearch).not.toHaveBeenCalled();
    expect(mocks.toolLoop).not.toHaveBeenCalled();
    expect(mocks.invokeModel.mock.calls[0][1].messages.at(-1).content).toContain('Verified repository evidence');
  });
});


it('does not restart an orchestra tool loop after an upstream 504', async () => {
  mocks.toolLoop.mockRejectedValueOnce(new GatewayError('unavailable', { kind: 'http', httpStatus: 504 }));
  const turn = await attemptCompanyCredentialChat({
    systemPrompt: 'Worker verification', organizationId: 'org', projectId: new Types.ObjectId(), userId: 'a'.repeat(24),
    userText: 'Plan briefing ' + 'x'.repeat(7000) + 'VERIFY_LAST_STEP', priorTurns: [], modelProfileId: 'a'.repeat(24), model: 'local',
    forceToolLoop: true, stopOnUpstreamFailure: true, toolProfile: 'repo', repoContextBlock: 'REPO_EVIDENCE',
  });
  expect(turn.role).toBe('status');
  expect(turn.text).toContain('HTTP 504 (upstream timeout)');
  expect(turn.debugHint).toContain('httpStatus=504');
  expect(mocks.toolLoop).toHaveBeenCalledTimes(1);
  expect(mocks.invokeModel).not.toHaveBeenCalled();
  const message = mocks.toolLoop.mock.calls[0][0].messages.at(-1).content;
  expect(message).toContain('VERIFY_LAST_STEP');
  expect(message).toContain('REPO_EVIDENCE');
});

beforeEach(() => {
  vi.clearAllMocks();
  mocks.reserveBudget.mockResolvedValue(undefined);
  mocks.settle.mockResolvedValue(undefined);
  mocks.decrementFree.mockResolvedValue(undefined);
  mocks.findLock.mockImplementation(() => {
    const p = Promise.resolve(null);
    return Object.assign(p, { session: () => Promise.resolve(null) });
  });
  mocks.updateLock.mockResolvedValue({ matchedCount: 1 });
  mocks.deleteLock.mockImplementation(() => Promise.resolve({}));
  mocks.createRun.mockResolvedValue([{ _id: runId }]);
  mocks.updateRun.mockResolvedValue({});
  mocks.findUpdateRun.mockResolvedValue({ _id: runId, revision: 1 });
  mocks.createEvent.mockResolvedValue([]);
  mocks.findBudget.mockResolvedValue({ _id: new Types.ObjectId() });
  // Default: repo assist unavailable so free digs still exercise the tool loop.
  mocks.repoAssist.mockRejectedValue(new Error('repo assist offline'));
  mocks.imageSearch.mockResolvedValue({
    query: '',
    hits: [],
    note: 'No image hits.',
    providersTried: [],
    toolsUsed: ['image_search'],
    hitCount: 0,
  });
  mocks.gatewayFromProfile.mockResolvedValue({
    gateway: {
      endpoint: 'https://rogly.example/v1/chat/completions',
      bearerToken: 'tok',
      model: 'local',
      protocol: 'openai-chat',
      timeoutMs: 120000,
    },
    profile: { provider: 'custom', tier: 'local_remote' },
  });
  mocks.getPolicy.mockResolvedValue({
    reservationMicros: 0,
    organizationLimitMicros: 100,
    projectLimitMicros: 75,
    noProviderFee: true,
    dailyRequestLimit: 100,
    minimumIntervalSeconds: 1,
    maxOutputTokens: 1024,
    digest: 'd',
  });
  mocks.transaction.mockImplementation(async (work: (session: unknown) => Promise<unknown>) =>
    work({})
  );
});

describe('attemptCompanyCredentialChat free tools', () => {
  it('prefers plain invoke for free greetings without the tool loop', async () => {
    mocks.invokeModel.mockResolvedValue({
      content: 'plain hello',
      model: 'local',
      inputTokens: 1,
      outputTokens: 2,
      latencyMs: 5,
      finishReason: 'stop',
    });

    const turn = await attemptCompanyCredentialChat({
      systemPrompt: 'You are helpful.',
      organizationId: 'org',
      projectId: new Types.ObjectId(),
      userId: 'a'.repeat(24),
      userText: 'hello',
      priorTurns: [],
      modelProfileId: 'b'.repeat(24),
      model: 'local',
    });

    expect(mocks.toolLoop).not.toHaveBeenCalled();
    expect(mocks.invokeModel).toHaveBeenCalled();
    expect(turn).toMatchObject({ role: 'assistant', text: 'plain hello', noProviderFee: true });
  });

  it('uses the tool loop for free image-style asks', async () => {
    mocks.toolLoop.mockResolvedValue({
      content: 'drew something',
      toolCallsMade: ['image_generate'],
      artifacts: [],
      inputTokens: 1,
      outputTokens: 2,
      latencyMs: 5,
    });

    const turn = await attemptCompanyCredentialChat({
      systemPrompt: 'You are helpful.',
      organizationId: 'org',
      projectId: new Types.ObjectId(),
      userId: 'a'.repeat(24),
      userText: 'please generate an image of a cat',
      priorTurns: [],
      modelProfileId: 'b'.repeat(24),
      model: 'local',
    });

    expect(mocks.toolLoop).toHaveBeenCalled();
    expect(mocks.toolLoop.mock.calls[0]?.[0]).toMatchObject({ includeImageTool: true });
    expect(turn).toMatchObject({ role: 'assistant', text: 'drew something', noProviderFee: true });
  });

  it('falls back to plain when free plain-first fails and tools also fail', async () => {
    mocks.invokeModel
      .mockRejectedValueOnce(new GatewayError('invalid_response'))
      .mockResolvedValue({
        content: 'plain local reply',
        model: 'local',
        inputTokens: 1,
        outputTokens: 2,
        latencyMs: 5,
        finishReason: 'stop',
      });
    mocks.toolLoop.mockRejectedValue(new GatewayError('invalid_response'));

    const turn = await attemptCompanyCredentialChat({
      systemPrompt: 'You are helpful.',
      organizationId: 'org',
      projectId: new Types.ObjectId(),
      userId: 'a'.repeat(24),
      userText: 'hello',
      priorTurns: [],
      modelProfileId: 'b'.repeat(24),
      model: 'local',
    });

    expect(mocks.toolLoop).toHaveBeenCalled();
    expect(mocks.invokeModel).toHaveBeenCalled();
    expect(mocks.webSearch).not.toHaveBeenCalled();
    expect(turn).toMatchObject({
      role: 'assistant',
      text: 'plain local reply',
      noProviderFee: true,
    });
  });

  it('prefers Nucleas web_search assist before the tool loop on factual lookups', async () => {
    mocks.webSearch.mockResolvedValue({
      query: 'who are the top 5 scorers for Arsenal all time?',
      note: 'Sparse.',
      hits: [{ title: 'Thierry Henry', url: 'https://example.com/h', snippet: '226 goals' }],
    });
    mocks.invokeModel.mockResolvedValue({
      content: 'Thierry Henry is Arsenal’s all-time top scorer.',
      model: 'local',
      inputTokens: 1,
      outputTokens: 2,
      latencyMs: 5,
      finishReason: 'stop',
    });

    const turn = await attemptCompanyCredentialChat({
      systemPrompt: 'You are helpful.',
      organizationId: 'org',
      projectId: new Types.ObjectId(),
      userId: 'a'.repeat(24),
      userText: 'who are the top 5 scorers for Arsenal all time?',
      priorTurns: [],
      modelProfileId: 'b'.repeat(24),
      model: 'local',
      includeRepoTools: false,
    });

    expect(mocks.toolLoop).not.toHaveBeenCalled();
    expect(mocks.webSearch).toHaveBeenCalled();
    expect(mocks.invokeModel).toHaveBeenCalled();
    const invokeArg = mocks.invokeModel.mock.calls[0]?.[1] as {
      messages: { role: string; content: string }[];
    };
    const userMsg = invokeArg.messages.find((m) => m.role === 'user')?.content ?? '';
    expect(userMsg).toMatch(/Web search results/);
    expect(userMsg).toMatch(/Thierry Henry/);
    expect(turn).toMatchObject({
      role: 'assistant',
      text: 'Thierry Henry is Arsenal’s all-time top scorer.',
      toolsUsed: expect.arrayContaining(['web_search', 'image_search']),
      noProviderFee: true,
    });
    expect(mocks.imageSearch).toHaveBeenCalled();
  });

  it('runs web + image assist for info digs that ask for screenshots without tool loop', async () => {
    mocks.webSearch.mockResolvedValue({
      query: 'Castlevania Revamped',
      note: 'From searxng.',
      hits: [
        {
          title: 'Castlevania ReVamped',
          url: 'https://www.inverteddungeon.com/index.php?section=fanworks&page=game_castlevania_revamped',
          snippet: 'Fan game',
          provider: 'searxng',
        },
      ],
      toolsUsed: ['web_search', 'web_fetch'],
      providersTried: ['searxng'],
      hitCount: 1,
      fetchCount: 1,
    });
    mocks.imageSearch.mockResolvedValue({
      query: 'Castlevania Revamped',
      note: 'Found 1.',
      hits: [
        {
          title: 'ReVamped screenshot',
          imageUrl: 'https://cdn.example.com/revamped.png',
          contextUrl: 'https://example.com/page',
          provider: 'searxng',
          snippet: 'Gameplay',
        },
      ],
      providersTried: ['searxng'],
      toolsUsed: ['image_search'],
      hitCount: 1,
    });
    mocks.invokeModel.mockResolvedValue({
      content: 'Castlevania ReVamped is a fan remake. Screenshot: https://cdn.example.com/revamped.png',
      model: 'local',
      inputTokens: 1,
      outputTokens: 2,
      latencyMs: 5,
      finishReason: 'stop',
    });

    const turn = await attemptCompanyCredentialChat({
      systemPrompt: 'You are helpful.',
      organizationId: 'org',
      projectId: new Types.ObjectId(),
      userId: 'a'.repeat(24),
      userText:
        'find me as much information as possible about the game Castlevania Revamped, including screenshots',
      priorTurns: [],
      modelProfileId: 'b'.repeat(24),
      model: 'local',
      includeRepoTools: false,
    });

    expect(mocks.toolLoop).not.toHaveBeenCalled();
    expect(mocks.webSearch).toHaveBeenCalled();
    expect(mocks.imageSearch).toHaveBeenCalled();
    const invokeArg = mocks.invokeModel.mock.calls[0]?.[1] as {
      messages: { role: string; content: string }[];
    };
    const userMsg = invokeArg.messages.find((m) => m.role === 'user')?.content ?? '';
    expect(userMsg).toMatch(/Web search results/);
    expect(userMsg).toMatch(/Image search results/);
    expect(userMsg).toMatch(/cdn\.example\.com\/revamped\.png/);
    expect(turn).toMatchObject({
      role: 'assistant',
      toolsUsed: expect.arrayContaining(['web_search', 'image_search']),
      noProviderFee: true,
      artifacts: [
        expect.objectContaining({
          kind: 'image',
          url: 'https://cdn.example.com/revamped.png',
        }),
      ],
    });
  });

  it('resolves anaphoric follow-ups using prior user turns for search', async () => {
    mocks.webSearch.mockResolvedValue({
      query: 'Castlevania',
      note: 'ok',
      hits: [{ title: 'Castlevania ReVamped', url: 'https://example.com/c', snippet: 'Fan remake' }],
      toolsUsed: ['web_search'],
      providersTried: ['searxng'],
      hitCount: 1,
      fetchCount: 0,
    });
    mocks.invokeModel.mockResolvedValue({
      content: 'Found it — Castlevania ReVamped.',
      model: 'local',
      inputTokens: 1,
      outputTokens: 2,
      latencyMs: 5,
      finishReason: 'stop',
    });

    await attemptCompanyCredentialChat({
      systemPrompt: 'You are helpful.',
      organizationId: 'org',
      projectId: new Types.ObjectId(),
      userId: 'a'.repeat(24),
      userText: "it's a fan remake, and it does exist. see if you can find it",
      priorTurns: [
        {
          role: 'user',
          text: 'find me as much information as possible about the game Castlevania Revamped, including screenshots',
        },
        { role: 'assistant', text: 'I could not find it.' },
      ],
      modelProfileId: 'b'.repeat(24),
      model: 'local',
      includeRepoTools: false,
    });

    expect(mocks.toolLoop).not.toHaveBeenCalled();
    const searchArg = String(mocks.webSearch.mock.calls[0]?.[0] ?? '');
    expect(searchArg).toMatch(/Castlevania Revamped/i);
  });

  it('retries plain invoke once after assist when the free host returns 504', async () => {
    mocks.webSearch.mockResolvedValue({
      query: 'who are the top 5 scorers for Arsenal all time?',
      note: 'Sparse.',
      hits: [{ title: 'Thierry Henry', url: 'https://example.com/h', snippet: '226 goals' }],
      toolsUsed: ['web_search'],
      providersTried: ['wikipedia'],
      hitCount: 1,
      fetchCount: 0,
    });
    mocks.invokeModel
      .mockRejectedValueOnce(new GatewayError('unavailable', { kind: 'http', httpStatus: 504 }))
      .mockResolvedValue({
        content: 'Thierry Henry leads.',
        model: 'local',
        inputTokens: 1,
        outputTokens: 2,
        latencyMs: 5,
        finishReason: 'stop',
      });

    const turn = await attemptCompanyCredentialChat({
      systemPrompt: 'You are helpful.',
      organizationId: 'org',
      projectId: new Types.ObjectId(),
      userId: 'a'.repeat(24),
      userText: 'who are the top 5 scorers for Arsenal all time?',
      priorTurns: [],
      modelProfileId: 'b'.repeat(24),
      model: 'local',
      includeRepoTools: false,
    });

    expect(mocks.invokeModel).toHaveBeenCalledTimes(2);
    expect(turn).toMatchObject({
      role: 'assistant',
      text: 'Thierry Henry leads.',
      toolsUsed: expect.arrayContaining(['web_search', 'image_search']),
      noProviderFee: true,
    });
  });

  it('skips proactive web_search assist when project repo tools are enabled', async () => {
    mocks.toolLoop.mockResolvedValue({
      content: 'From the repo rules system…',
      toolCallsMade: ['repo_tree', 'repo_read'],
      artifacts: [],
      inputTokens: 1,
      outputTokens: 2,
      latencyMs: 5,
    });

    const turn = await attemptCompanyCredentialChat({
      systemPrompt: 'You are helpful.',
      organizationId: 'org',
      projectId: new Types.ObjectId(),
      userId: 'a'.repeat(24),
      userText: 'who are the top 5 scorers for Arsenal all time?',
      priorTurns: [],
      modelProfileId: 'b'.repeat(24),
      model: 'local',
      includeRepoTools: true,
    });

    expect(mocks.webSearch).not.toHaveBeenCalled();
    expect(mocks.toolLoop).toHaveBeenCalled();
    expect(turn).toMatchObject({
      role: 'assistant',
      text: 'From the repo rules system…',
      toolsUsed: ['repo_tree', 'repo_read'],
      noProviderFee: true,
    });
  });

  it('uses Nucleas repo assist for project-internal rules questions on free credentials', async () => {
    mocks.repoAssist.mockResolvedValue({
      ok: true,
      okReads: 2,
      note: 'Read 2 file(s).',
      toolsUsed: ['repo_tree', 'repo_read'],
      contextBlock: 'Repository dig: task rules in IdeTaskRulesPanel',
      evidenceBlock: 'File loadTaskRules.ts:\nexport async function loadIdeTaskRuleTexts',
    });
    mocks.invokeModel.mockResolvedValue({
      content: 'Task rules live in IdeTaskRulesPanel and loadIdeTaskRuleTexts.',
      inputTokens: 10,
      outputTokens: 20,
      latencyMs: 5,
      finishReason: 'stop',
    });

    const turn = await attemptCompanyCredentialChat({
      systemPrompt: 'You are helpful.',
      organizationId: 'org',
      projectId: new Types.ObjectId(),
      userId: 'a'.repeat(24),
      userText: 'what does our rules system do and how exactly does it work?',
      priorTurns: [],
      modelProfileId: 'b'.repeat(24),
      model: 'local',
      includeRepoTools: true,
    });

    expect(mocks.webSearch).not.toHaveBeenCalled();
    expect(mocks.repoAssist).toHaveBeenCalled();
    expect(mocks.toolLoop).not.toHaveBeenCalled();
    expect(mocks.invokeModel).toHaveBeenCalled();
    expect(turn).toMatchObject({
      role: 'assistant',
      toolsUsed: ['repo_tree', 'repo_read'],
      noProviderFee: true,
      costMicros: 0,
    });
  });

  it('skips proactive repo assist when repoContextBlock is provided', async () => {
    mocks.toolLoop.mockResolvedValue({
      content: 'IDE context loads via chatHistory.',
      toolCallsMade: ['repo_read'],
      artifacts: [],
      inputTokens: 1,
      outputTokens: 2,
      latencyMs: 1,
    });

    await attemptCompanyCredentialChat({
      systemPrompt: 'Worker stage.',
      organizationId: 'org',
      projectId: new Types.ObjectId(),
      userId: 'a'.repeat(24),
      userText: 'how do we handle context in our IDE?',
      priorTurns: [],
      modelProfileId: 'b'.repeat(24),
      model: 'local',
      includeRepoTools: true,
      forceToolLoop: true,
      repoContextBlock: 'File chatHistory.ts:\nexport async function loadIdeChatHistory',
    });

    expect(mocks.repoAssist).not.toHaveBeenCalled();
    expect(mocks.toolLoop).toHaveBeenCalled();
  });

  it('falls back to the tool loop for project-internal asks when repo assist fails', async () => {
    mocks.toolLoop.mockResolvedValue({
      content: 'Task rules live in IdeTaskRulesPanel and loadIdeTaskRuleTexts.',
      toolCallsMade: ['repo_tree', 'repo_read'],
      artifacts: [],
      inputTokens: 10,
      outputTokens: 20,
      latencyMs: 5,
    });

    const turn = await attemptCompanyCredentialChat({
      systemPrompt: 'You are helpful.',
      organizationId: 'org',
      projectId: new Types.ObjectId(),
      userId: 'a'.repeat(24),
      userText: 'what does our rules system do and how exactly does it work?',
      priorTurns: [],
      modelProfileId: 'b'.repeat(24),
      model: 'local',
      includeRepoTools: true,
    });

    expect(mocks.webSearch).not.toHaveBeenCalled();
    expect(mocks.toolLoop).toHaveBeenCalled();
    expect(turn).toMatchObject({
      role: 'assistant',
      toolsUsed: ['repo_tree', 'repo_read'],
      noProviderFee: true,
      costMicros: 0,
    });
  });

  it('forces the tool loop for orchestra-wrapped Worker text over 500 chars', async () => {
    mocks.toolLoop.mockResolvedValue({
      content: 'Rules are stored as project task rules and injected into prompts.',
      toolCallsMade: ['repo_tree', 'repo_read'],
      artifacts: [],
      inputTokens: 10,
      outputTokens: 20,
      latencyMs: 5,
    });

    const wrapped = [
      'User request:',
      'what does our rules system actually do and how does it work?',
      '',
      'Planner briefing / jobs:',
      'Dig the repo thoroughly. '.repeat(40),
    ].join('\n');
    expect(wrapped.length).toBeGreaterThan(500);

    const turn = await attemptCompanyCredentialChat({
      systemPrompt: 'You are helpful.',
      organizationId: 'org',
      projectId: new Types.ObjectId(),
      userId: 'a'.repeat(24),
      userText: wrapped,
      priorTurns: [],
      modelProfileId: 'b'.repeat(24),
      model: 'local',
      includeRepoTools: true,
    });

    expect(mocks.invokeModel).not.toHaveBeenCalled();
    expect(mocks.toolLoop).toHaveBeenCalled();
    expect(turn).toMatchObject({
      role: 'assistant',
      toolsUsed: ['repo_tree', 'repo_read'],
      noProviderFee: true,
    });
  });

  it('retries with a larger token budget after empty_content finishReason=length', async () => {
    mocks.toolLoop.mockRejectedValue(
      new GatewayError('invalid_response', {
        kind: 'empty_content',
        finishReason: 'length',
        contentChars: 0,
        hasToolCalls: false,
        hasReasoning: false,
      })
    );
    mocks.invokeModel.mockResolvedValue({
      content: '```nucleas-plan\n{"title":"Blog","summary":"Add a blog","steps":["IA","UX"]}\n```',
      inputTokens: 10,
      outputTokens: 200,
      latencyMs: 5,
      finishReason: 'stop',
    });

    const turn = await attemptCompanyCredentialChat({
      systemPrompt: 'Planner stage.',
      organizationId: 'org',
      projectId: new Types.ObjectId(),
      userId: 'a'.repeat(24),
      userText: 'Plan a blog for Playbound with UX mockups.',
      priorTurns: [],
      modelProfileId: 'b'.repeat(24),
      model: 'local',
      includeRepoTools: true,
      forceToolLoop: true,
      maxOutputTokensOverride: 8192,
    });

    expect(turn.role).toBe('assistant');
    expect(turn.text).toMatch(/nucleas-plan|Blog/);
    expect(mocks.invokeModel).toHaveBeenCalled();
    const invokeArg = mocks.invokeModel.mock.calls.at(-1)?.[1] as { maxOutputTokens?: number };
    // Even the length retry remains within one quarter of this deployment's context window.
    expect(invokeArg.maxOutputTokens).toBeLessThanOrEqual(4096);
  });

  it('forces the tool loop when forceToolLoop is set even for short non-lookup asks', async () => {
    mocks.toolLoop.mockResolvedValue({
      content: 'Noted.',
      toolCallsMade: ['repo_tree'],
      artifacts: [],
      inputTokens: 5,
      outputTokens: 5,
      latencyMs: 3,
    });

    const turn = await attemptCompanyCredentialChat({
      systemPrompt: 'You are helpful.',
      organizationId: 'org',
      projectId: new Types.ObjectId(),
      userId: 'a'.repeat(24),
      userText: 'thanks',
      priorTurns: [],
      modelProfileId: 'b'.repeat(24),
      model: 'local',
      includeRepoTools: true,
      forceToolLoop: true,
    });

    expect(mocks.invokeModel).not.toHaveBeenCalled();
    expect(mocks.toolLoop).toHaveBeenCalled();
    expect(turn).toMatchObject({ role: 'assistant', toolsUsed: ['repo_tree'] });
  });

  it('retries assist when tools fail with a non-GatewayError on a factual lookup', async () => {
    mocks.webSearch
      .mockRejectedValueOnce(new Error('search briefly unavailable'))
      .mockResolvedValue({
        query: 'who won the latest champions league final?',
        note: 'Sparse.',
        hits: [{ title: 'Final', url: 'https://example.com/f', snippet: 'Result' }],
      });
    mocks.invokeModel
      .mockRejectedValueOnce(new GatewayError('invalid_response'))
      .mockResolvedValue({
        content: 'Grounded from Nucleas search.',
        model: 'local',
        inputTokens: 1,
        outputTokens: 2,
        latencyMs: 5,
        finishReason: 'stop',
      });
    mocks.toolLoop.mockRejectedValue(new Error('unexpected tool schema'));

    const turn = await attemptCompanyCredentialChat({
      systemPrompt: 'You are helpful.',
      organizationId: 'org',
      projectId: new Types.ObjectId(),
      userId: 'a'.repeat(24),
      userText: 'who won the latest champions league final?',
      priorTurns: [],
      modelProfileId: 'b'.repeat(24),
      model: 'local',
      includeRepoTools: false,
    });

    expect(mocks.toolLoop).toHaveBeenCalled();
    expect(mocks.webSearch).toHaveBeenCalledTimes(2);
    expect(turn).toMatchObject({
      role: 'assistant',
      text: 'Grounded from Nucleas search.',
      toolsUsed: expect.arrayContaining(['web_search', 'image_search']),
      noProviderFee: true,
    });
    expect(turn.text).not.toMatch(/model call failed/i);
  });

  it('degrades to plain knowledge when Nucleas search throws on a lookup', async () => {
    mocks.webSearch.mockRejectedValue(new Error('ddg unavailable'));
    mocks.invokeModel.mockResolvedValue({
      content: 'Answer from model knowledge.',
      model: 'local',
      inputTokens: 1,
      outputTokens: 2,
      latencyMs: 5,
      finishReason: 'stop',
    });

    const turn = await attemptCompanyCredentialChat({
      systemPrompt: 'You are helpful.',
      organizationId: 'org',
      projectId: new Types.ObjectId(),
      userId: 'a'.repeat(24),
      userText: 'who are the top 5 scorers for Arsenal all time?',
      priorTurns: [],
      modelProfileId: 'b'.repeat(24),
      model: 'local',
      includeRepoTools: false,
    });

    expect(mocks.toolLoop).not.toHaveBeenCalled();
    expect(turn).toMatchObject({
      role: 'assistant',
      text: 'Answer from model knowledge.',
      noProviderFee: true,
    });
    expect(turn.text).not.toMatch(/model call failed/i);
  });

  it('retries plain invokeModel when free tools fail with a non-GatewayError', async () => {
    mocks.invokeModel
      .mockRejectedValueOnce(new GatewayError('invalid_response'))
      .mockResolvedValue({
        content: 'plain after unknown tool failure',
        model: 'local',
        inputTokens: 1,
        outputTokens: 2,
        latencyMs: 5,
        finishReason: 'stop',
      });
    mocks.toolLoop.mockRejectedValue(new Error('unexpected tool schema'));

    const turn = await attemptCompanyCredentialChat({
      systemPrompt: 'You are helpful.',
      organizationId: 'org',
      projectId: new Types.ObjectId(),
      userId: 'a'.repeat(24),
      userText: 'hello',
      priorTurns: [],
      modelProfileId: 'b'.repeat(24),
      model: 'local',
    });

    expect(mocks.toolLoop).toHaveBeenCalled();
    expect(mocks.invokeModel).toHaveBeenCalled();
    expect(turn).toMatchObject({
      role: 'assistant',
      text: 'plain after unknown tool failure',
      noProviderFee: true,
    });
  });

  it('uses host-focused invalid_response copy when free tools and plain both fail', async () => {
    mocks.toolLoop.mockRejectedValue(new GatewayError('invalid_response'));
    mocks.invokeModel.mockRejectedValue(new GatewayError('invalid_response'));

    const turn = await attemptCompanyCredentialChat({
      systemPrompt: 'You are helpful.',
      organizationId: 'org',
      projectId: new Types.ObjectId(),
      userId: 'a'.repeat(24),
      userText: 'hello',
      priorTurns: [],
      modelProfileId: 'b'.repeat(24),
      model: 'local',
    });

    expect(turn).toMatchObject({
      role: 'status',
      failureCategory: 'invalid_response',
      noProviderFee: true,
    });
    expect(turn.debugHint).toMatch(/code=invalid_response/);
    expect(turn.text).toMatch(/invalid response/i);
    expect(turn.text).not.toMatch(/commercial/i);
    expect(turn.text).not.toMatch(/image generation/i);
  });

  it('uses clearer unavailable copy when the free host fails after tool retry', async () => {
    mocks.toolLoop.mockRejectedValue(new GatewayError('unavailable'));
    mocks.invokeModel.mockRejectedValue(new GatewayError('unavailable'));

    const turn = await attemptCompanyCredentialChat({
      systemPrompt: 'You are helpful.',
      organizationId: 'org',
      projectId: new Types.ObjectId(),
      userId: 'a'.repeat(24),
      userText: 'hello',
      priorTurns: [],
      modelProfileId: 'b'.repeat(24),
      model: 'local',
    });

    expect(turn).toMatchObject({
      role: 'status',
      failureCategory: 'unavailable',
    });
    expect(turn.text).toMatch(/Local model request failed/);
    expect(turn.text).toMatch(/diagnostic details/);
  });
});

describe('attemptCompanyCredentialChat commercial', () => {
  beforeEach(() => {
    mocks.gatewayFromProfile.mockResolvedValue({
      gateway: {
        endpoint: 'https://api.openai.com/v1/chat/completions',
        bearerToken: 'tok',
        model: 'gpt',
        protocol: 'openai-chat',
        timeoutMs: 60000,
      },
      profile: { provider: 'openai', tier: 'commercial' },
    });
    mocks.getPolicy.mockResolvedValue({
      reservationMicros: 25,
      organizationLimitMicros: 100,
      projectLimitMicros: 75,
      noProviderFee: true,
      dailyRequestLimit: 100,
      minimumIntervalSeconds: 1,
      maxOutputTokens: 1024,
      digest: 'd',
    });
  });

  it('ignores platform noProviderFee for commercial credentials', async () => {
    mocks.toolLoop.mockResolvedValue({
      content: 'paid reply',
      toolCallsMade: [],
      artifacts: [],
      inputTokens: 1,
      outputTokens: 2,
      latencyMs: 5,
    });

    const turn = await attemptCompanyCredentialChat({
      systemPrompt: 'You are helpful.',
      organizationId: 'org',
      projectId: new Types.ObjectId(),
      userId: 'a'.repeat(24),
      userText: 'hello',
      priorTurns: [],
      modelProfileId: 'b'.repeat(24),
      model: 'gpt',
    });

    expect(turn).toMatchObject({
      role: 'assistant',
      text: 'paid reply',
      noProviderFee: false,
      reservedMicros: 25,
    });
  });

  it('settles paid turns with list-price estimates when usage is known', async () => {
    mocks.gatewayFromProfile.mockResolvedValue({
      gateway: {
        endpoint: 'https://openrouter.ai/api/v1/chat/completions',
        bearerToken: 'tok',
        model: 'openai/gpt-5.6-sol',
        protocol: 'openai-chat',
        timeoutMs: 60000,
      },
      profile: { provider: 'openrouter', tier: 'commercial' },
    });
    mocks.toolLoop.mockResolvedValue({
      content: 'sol reply',
      toolCallsMade: [],
      artifacts: [],
      inputTokens: 10_000,
      outputTokens: 2_000,
      latencyMs: 5,
    });

    const turn = await attemptCompanyCredentialChat({
      systemPrompt: 'You are helpful.',
      organizationId: 'org',
      projectId: new Types.ObjectId(),
      userId: 'a'.repeat(24),
      userText: 'hello',
      priorTurns: [],
      modelProfileId: 'b'.repeat(24),
      model: 'openai/gpt-5.6-sol',
    });

    // 10k * $4/1M + 2k * $20/1M = $0.04 + $0.04 = $0.08 = 80_000 micros
    expect(turn).toMatchObject({
      role: 'assistant',
      text: 'sol reply',
      noProviderFee: false,
      costMicros: 80_000,
    });
  });

  it('retries plain invokeModel when the tool loop fails', async () => {
    mocks.toolLoop.mockRejectedValue(new GatewayError('unavailable'));
    mocks.invokeModel.mockResolvedValue({
      content: 'plain paid reply',
      model: 'gpt',
      inputTokens: 1,
      outputTokens: 2,
      latencyMs: 5,
      finishReason: 'stop',
    });

    const turn = await attemptCompanyCredentialChat({
      systemPrompt: 'You are helpful.',
      organizationId: 'org',
      projectId: new Types.ObjectId(),
      userId: 'a'.repeat(24),
      userText: 'hello',
      priorTurns: [],
      modelProfileId: 'b'.repeat(24),
      model: 'gpt',
    });

    expect(mocks.toolLoop).toHaveBeenCalled();
    expect(mocks.invokeModel).toHaveBeenCalled();
    expect(mocks.repoAssist).not.toHaveBeenCalled();
    expect(turn).toMatchObject({
      role: 'assistant',
      text: 'plain paid reply',
      noProviderFee: false,
    });
  });

  it('uses Nucleas repo assist after commercial tool-loop failure on project-internal asks', async () => {
    mocks.toolLoop.mockRejectedValue(new GatewayError('unavailable'));
    mocks.repoAssist.mockResolvedValue({
      ok: true,
      okReads: 3,
      note: 'Read 3 file(s).',
      toolsUsed: ['repo_tree', 'repo_read'],
      contextBlock: 'Repository dig: loadTaskRules injects rule texts',
      evidenceBlock: 'File loadTaskRules.ts:\nexport async function loadIdeTaskRuleTexts',
    });
    mocks.invokeModel.mockResolvedValue({
      content: 'Rules are prompt-injected project docs loaded by loadIdeTaskRuleTexts.',
      model: 'gpt',
      inputTokens: 10,
      outputTokens: 20,
      latencyMs: 5,
      finishReason: 'stop',
    });

    const turn = await attemptCompanyCredentialChat({
      systemPrompt: 'You are helpful.',
      organizationId: 'org',
      projectId: new Types.ObjectId(),
      userId: 'a'.repeat(24),
      userText: 'how does our rules system work exactly?',
      priorTurns: [],
      modelProfileId: 'b'.repeat(24),
      model: 'gpt',
      includeRepoTools: true,
    });

    expect(mocks.toolLoop).toHaveBeenCalled();
    expect(mocks.repoAssist).toHaveBeenCalled();
    expect(mocks.invokeModel).toHaveBeenCalled();
    const invokeArg = mocks.invokeModel.mock.calls[0]?.[1] as {
      messages?: { role: string; content: string }[];
    };
    const system = String(invokeArg?.messages?.[0]?.content ?? '');
    expect(system).toMatch(/Do not claim tools failed/i);
    expect(system).not.toMatch(/Tools failed on this host/i);
    expect(turn).toMatchObject({
      role: 'assistant',
      toolsUsed: ['repo_tree', 'repo_read'],
      noProviderFee: false,
    });
  });

  it('surfaces unavailable when tools and plain both fail', async () => {
    mocks.toolLoop.mockRejectedValue(new GatewayError('unavailable'));
    mocks.invokeModel.mockRejectedValue(new GatewayError('unavailable'));

    const turn = await attemptCompanyCredentialChat({
      systemPrompt: 'You are helpful.',
      organizationId: 'org',
      projectId: new Types.ObjectId(),
      userId: 'a'.repeat(24),
      userText: 'hello',
      priorTurns: [],
      modelProfileId: 'b'.repeat(24),
      model: 'gpt',
    });

    expect(turn).toMatchObject({
      role: 'status',
      failureCategory: 'unavailable',
      text: 'The remote model endpoint was unreachable or returned an error.',
      noProviderFee: false,
    });
  });
  it.each([400, 402])('releases a paid hold after an initial HTTP %i rejection', async (httpStatus) => {
    mocks.invokeModel.mockRejectedValue(new GatewayError('unavailable', { kind: 'http', httpStatus }));
    const turn = await attemptCompanyCredentialChat({ systemPrompt: 'Assistant', organizationId: 'org', projectId: new Types.ObjectId(), userId: 'a'.repeat(24), userText: 'hello', priorTurns: [], modelProfileId: 'b'.repeat(24), model: 'gpt', forcePlain: true, toolProfile: 'none' });
    expect(turn).toMatchObject({ role: 'status', costMicros: 0 });
    expect(mocks.settle).toHaveBeenCalledWith('org', runId, 0, expect.anything());
  });
  it('retains the hold when a tool response preceded a rejected follow-up', async () => {
    mocks.toolLoop.mockImplementation(async (input: { onModelResponse?: () => void }) => {
      input.onModelResponse?.();
      throw new GatewayError('unavailable', { kind: 'http', httpStatus: 402 });
    });
    const turn = await attemptCompanyCredentialChat({ systemPrompt: 'Assistant', organizationId: 'org', projectId: new Types.ObjectId(), userId: 'a'.repeat(24), userText: 'hello', priorTurns: [], modelProfileId: 'b'.repeat(24), model: 'gpt', forceToolLoop: true, stopOnUpstreamFailure: true });
    expect(turn).toMatchObject({ role: 'status', costMicros: null });
    expect(mocks.settle).toHaveBeenCalledWith('org', runId, null, expect.anything());
  });

});
