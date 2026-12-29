import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
const chat = vi.hoisted(() => vi.fn());
vi.mock('@/lib/ai/companyChat', () => ({ attemptCompanyCredentialChat: chat }));
vi.mock('@/lib/ai/company/assistantLedger', () => ({ assistantLedgerProjectId: () => 'ledger' }));
const engine = vi.hoisted(() => ({ settings: { defaultCostLevel: 'medium', overrides: {}, priceCeilings: {} }, selection: {} as unknown }));
vi.mock('./select', () => ({ readEngineSettings: async () => engine.settings, selectModel: async (_org:string,_need:string,_level:string,options?:{decisionRecovery?:string[]}) => options?.decisionRecovery ? {primary:free} : engine.selection }));

import { askEngine } from './ask';

const input = { organizationId: 'o', userId: 'u', need: 'write' as const, system: 's', user: 'u', maxTokens: 100 };
const free = { profileId: 'p1', model: 'free-model', free: true, label: 'Rogly' };
const paid = { profileId: 'p2', model: 'paid-model', free: false, label: 'OpenAI' };
const ok = (text: string) => ({ role: 'assistant', text });

beforeEach(() => {
  chat.mockReset();
});

describe('askEngine', () => {
  it('switches a bounded refusal directly to one checked free reviewer',async()=>{
    engine.selection={primary:paid,fallback:{...paid,model:'other-paid'}};
    chat.mockResolvedValueOnce({role:'status',text:'AI budget cannot reserve $2.00',costMicros:0}).mockResolvedValueOnce(ok('valid'));
    expect(await askEngine({...input,boundedDecision:true,maxAttempts:1})).toMatchObject({text:'valid',usedFallback:true,model:free.model});
    expect(chat.mock.calls.map(([c])=>c.model)).toEqual([paid.model,free.model]);
    expect(chat.mock.calls.every(([c])=>c.standIn===false)).toBe(true);
  });
  it('passes just the failed check to the replacement decision',async()=>{
    engine.selection={primary:free,fallback:paid};
    chat.mockResolvedValueOnce(ok('bad')).mockResolvedValueOnce(ok('good'));
    await askEngine({...input,boundedDecision:true,validate:text=>text==='bad'?'Use option 0 through 9':null});
    expect(chat.mock.calls[1][0].userText).toContain('Use option 0 through 9');
  });
  it('never sends a layout to an unapproved profile or paid route on a free pass',async()=>{
    engine.selection={primary:paid,fallback:free};
    const request={...input,level:'free' as const,need:'vision' as const,images:['data:image/png;base64,YQ=='],maxAttempts:1};
    expect(await askEngine({...request,allowedProfiles:['p2']})).toBeNull();
    expect(await askEngine({...request,allowedProfiles:[]})).toBeNull();
    expect(await askEngine({...request,allowedProfiles:['p1'],allowedModel:'different-model'})).toBeNull();
    expect(chat).not.toHaveBeenCalled();
  });
  it('falls back to the existing free worker if another call claims the daily pool first', async () => {
    engine.selection = { sharedChoice: { ...paid, free: true, sharedAllowance: true }, primary: free, fallback: null };
    chat.mockResolvedValueOnce({ role: 'status', text: 'shared_token_allowance', failureCategory: 'unavailable' }).mockResolvedValueOnce(ok('ready'));
    expect(await askEngine({ ...input, level: 'free', maxAttempts: 1 })).toMatchObject({ model: free.model, text: 'ready' });
    expect(chat.mock.calls[0][0]).toMatchObject({ requireSharedAllowance: true, standIn: false, forcePlain: true });
  });
  it('reports every structured attempt and applies the existing fallback policy to malformed plans', async () => {
    engine.selection = { primary: free, fallback: paid };
    chat.mockResolvedValueOnce({ ...ok('null'), costMicros: 0 }).mockResolvedValueOnce({ ...ok('{"action":"handoff"}'), costMicros: 1200 });
    const onAttempt = vi.fn();
    const result = await askEngine({ ...input, validate: text => text === 'null' ? 'Invalid plan' : null, onAttempt });
    expect(result).toMatchObject({model:'paid-model',usedFallback:true,costMicros:1200});
    expect(onAttempt.mock.calls.map(([step])=>step)).toEqual([{model:'free-model',free:true,costMicros:0,error:'Invalid plan',source:'auto'},{model:'paid-model',free:false,costMicros:1200,source:'auto'}]);
  });
  it('uses the engine pick for the need and reports the model', async () => {
    engine.selection = { primary: free, fallback: null };
    chat.mockResolvedValueOnce(ok('hello'));
    expect(await askEngine(input)).toEqual({ text: 'hello', model: 'free-model', usedFallback: false });
    expect(chat).toHaveBeenCalledWith(expect.objectContaining({ model: 'free-model', modelProfileId: 'p1', maxOutputTokensOverride: 100 }));
  });

  it('retries once on the level’s paid fallback when the free model fails (medium)', async () => {
    engine.selection = { primary: free, fallback: paid };
    chat.mockResolvedValueOnce({ role: 'error', text: '' }).mockResolvedValueOnce(ok('rescued'));
    expect(await askEngine(input)).toEqual({ text: 'rescued', model: 'paid-model', usedFallback: true });
    expect(chat).toHaveBeenCalledTimes(2);
  });

  it('never pays to retry when the level has no fallback, and returns null when nothing answers', async () => {
    engine.selection = { primary: free, fallback: null };
    chat.mockRejectedValueOnce(new Error('upstream down'));
    expect(await askEngine(input)).toBeNull();
    expect(chat).toHaveBeenCalledTimes(1);
    engine.selection = { primary: null, fallback: null };
    expect(await askEngine(input)).toBeNull();
  });
});

describe('askEngine time limits and waiting people', () => {
  it('does not give a fallback only the final few seconds of a shared decision window', async () => {
    const start = Date.now();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(start);
    engine.selection = { primary: free, fallback: paid };
    const onAttempt = vi.fn(), onFailure = vi.fn();
    chat.mockImplementationOnce(async () => { clock.mockReturnValue(start + 52_000); return { role: 'status', text: 'The first model failed.' }; });
    try {
      expect(await askEngine({ ...input, attemptTimeoutMs: 60_000, attemptDeadlineAt: start + 65_000, maxAttempts: 3, onAttempt, onFailure })).toBeNull();
      expect(chat).toHaveBeenCalledOnce();
      expect(onAttempt).toHaveBeenCalledOnce();
      expect(onFailure).toHaveBeenLastCalledWith({ model: paid.model, reason: expect.stringContaining('this model was not called') });
    } finally { clock.mockRestore(); }
  });

  it('caps recorded model attempts and prevents nested provider retries from bypassing the cap', async () => {
    engine.selection = { primary: paid, fallback: null, backups: [1, 2, 3].map(n => ({ ...paid, model: `backup-${n}`, profileId: `profile-${n}` })) };
    chat.mockResolvedValue({ role: 'status', text: 'Model unavailable.' });
    const onAttempt = vi.fn();
    expect(await askEngine({ ...input, maxAttempts: 3, onAttempt })).toBeNull();
    expect(chat.mock.calls.map(([call]) => call.model)).toEqual(['paid-model', 'backup-1', 'backup-2']);
    expect(chat.mock.calls.every(([call]) => call.standIn === false)).toBe(true);
    expect(onAttempt).toHaveBeenCalledTimes(3);
  });

  it('gives the fallback its own time when the free model times out', async () => {
    engine.selection = { primary: free, fallback: paid };
    const signals: AbortSignal[] = [];
    chat.mockImplementationOnce(async ({ signal }: { signal: AbortSignal }) => {
      signals.push(signal);
      await new Promise((resolve) => signal.addEventListener('abort', resolve));
      throw new Error('aborted');
    }).mockImplementationOnce(async ({ signal }: { signal: AbortSignal }) => {
      signals.push(signal);
      return ok('paid answer');
    });
    const failures: string[] = [];
    expect(await askEngine({ ...input, attemptTimeoutMs: 30, onFailure: (f) => failures.push(`${f.model}: ${f.reason}`) })).toEqual({ text: 'paid answer', model: 'paid-model', usedFallback: true });
    expect(signals[1]?.aborted).toBe(false);
    expect(failures).toEqual([expect.stringMatching(/^free-model: Timed out waiting for the model after \d+s \(its own time limit/)]);
  });

  it('queues a waiting person on the interactive free route before a paid retry', async () => {
    engine.selection = { primary: free, fallback: paid };
    chat.mockResolvedValueOnce(ok('right away'));
    expect(await askEngine({ ...input, interactive: true })).toEqual({ text: 'right away', model: 'free-model', usedFallback: false });
    expect(chat).toHaveBeenCalledWith(expect.objectContaining({ model: 'free-model', interactive: true }));
  });

  it('keeps background work and free-only levels on the free model', async () => {
    engine.selection = { primary: free, fallback: paid };
    chat.mockResolvedValueOnce(ok('queued'));
    expect(await askEngine(input)).toMatchObject({ model: 'free-model' });
    engine.selection = { primary: free, fallback: null };
    chat.mockResolvedValueOnce(ok('free only'));
    expect(await askEngine({ ...input, interactive: true })).toMatchObject({ model: 'free-model' });
  });

  describe('when a paid model fails', () => {
    const second = { profileId: 'p3', model: 'second-best', free: false, label: 'Anthropic' };
    const sameKey = { profileId: 'p2', model: 'same-key-model', free: false, label: 'OpenAI' };
    const third = { profileId: 'p4', model: 'third-best', free: false, label: 'Google' };

    it('tries the next best paid models in order until one answers', async () => {
      engine.selection = { primary: paid, fallback: null, backups: [second, third] };
      chat.mockResolvedValueOnce({ role: 'status', text: 'The model did not respond.' }).mockResolvedValueOnce({ role: 'status', text: 'Timed out.' }).mockResolvedValueOnce(ok('third answered'));
      expect(await askEngine({ ...input, need: 'plan' })).toEqual({ text: 'third answered', model: 'third-best', usedFallback: true });
      expect(chat.mock.calls.map((c) => c[0].model)).toEqual(['paid-model', 'second-best', 'third-best']);
    });

    it('skips other models on a credential that is out of credits', async () => {
      engine.selection = { primary: paid, fallback: null, backups: [sameKey, second] };
      chat.mockResolvedValueOnce({ role: 'status', text: 'Insufficient credits on this account.' }).mockResolvedValueOnce(ok('other provider answered'));
      expect(await askEngine({ ...input, need: 'plan' })).toEqual({ text: 'other provider answered', model: 'second-best', usedFallback: true });
      expect(chat.mock.calls.map((c) => c[0].model)).toEqual(['paid-model', 'second-best']);
    });

    it('covers the paid retry of a free model too', async () => {
      engine.selection = { primary: free, fallback: paid, backups: [second] };
      chat.mockResolvedValueOnce({ role: 'error', text: '' }).mockResolvedValueOnce({ role: 'status', text: 'No response.' }).mockResolvedValueOnce(ok('stand-in'));
      expect(await askEngine(input)).toMatchObject({ model: 'second-best' });
    });

    it('does not spend the inference retry allowance on empty accounts', async () => {
      engine.selection = { primary: paid, fallback: null, backups: [sameKey, second, third] };
      chat.mockResolvedValueOnce({ role: 'status', text: 'HTTP 402: credits depleted.' })
        .mockResolvedValueOnce({ role: 'status', text: 'Insufficient credits on this account.' })
        .mockResolvedValueOnce(ok('funded provider answered'));
      expect(await askEngine({ ...input, need: 'plan', maxAttempts: 1 })).toEqual({ text: 'funded provider answered', model: 'third-best', usedFallback: true });
      expect(chat.mock.calls.map(([call]) => call.model)).toEqual(['paid-model', 'second-best', 'third-best']);
    });

    it('stops when the shared AI budget refuses, instead of trying other paid models', async () => {
      engine.selection = { primary: paid, fallback: null, backups: [second, third] };
      chat.mockResolvedValueOnce({ role: 'status', text: 'AI budget cannot reserve this run.' });
      expect(await askEngine({ ...input, need: 'plan' })).toBeNull();
      expect(chat).toHaveBeenCalledTimes(1);
    });

    it('reports what every attempt cost together', async () => {
      engine.selection = { primary: paid, fallback: null, backups: [second] };
      chat.mockResolvedValueOnce({ role: 'status', text: 'No response.', costMicros: 300 }).mockResolvedValueOnce({ ...ok('answered'), costMicros: 1200 });
      expect(await askEngine({ ...input, need: 'plan' })).toEqual({ text: 'answered', model: 'second-best', usedFallback: true, costMicros: 1500 });
    });

    it('never starts paying when only a free model failed', async () => {
      engine.selection = { primary: free, fallback: null, backups: [second] };
      chat.mockResolvedValueOnce({ role: 'error', text: '' });
      expect(await askEngine(input)).toBeNull();
      expect(chat).toHaveBeenCalledTimes(1);
    });
  });
});
