import { describe, expect, it } from 'vitest';
import { isTextChatModel, dedupeAcrossCredentials, describeModel, findRegistryRow, type AvailableModel } from './catalog';
import { DEFAULT_PRICE_CEILINGS, MAX_BACKUPS, backupsFrom, checkScore, qualifiedFreeDecision, mergeOverrides, selectFrom, selectEditorialFrom, selectModel, type CostLevel, type Need } from './select';
import { buildModelMetaView } from '@/lib/ai/rolePipeline/modelMeta';

function model(id: string, free: boolean, price: number | null, profile = free ? 'rogly' : 'paid'): AvailableModel {
  const meta = buildModelMetaView({ id, free });
  return { profileId: profile, profileLabel: profile, provider: free ? 'custom' : 'openai', model: id, label: meta.label, free, strengths: meta.strengths, flagship: Boolean(meta.flagship), contextTokens: meta.contextTokens, blendedPricePer1M: free ? 0 : price, autoEligible: true, benchmark: null };
}

it('routes multimodal Nemotron text replies while excluding specialist scoring, audio and retrieval models', () => {
  expect(isTextChatModel('nvidia/nemotron-3-nano-omni:free', true)).toBe(true);
  for (const id of ['nvidia/nemotron-3.5-embed-8b:free', 'nvidia/nemotron-3.5-rerank-8b:free', 'respan/span-01-lite:free', 'fish-audio/s2.1:free']) expect(isTextChatModel(id)).toBe(false);
  expect(isTextChatModel('future-specialist:free', false)).toBe(false);
  expect(isTextChatModel('BAAI/bge-m3')).toBe(false);
  expect(isTextChatModel('Qwen/Qwen3.5-9B')).toBe(true);
});

const ROGLY = [
  model('google/gemma-4-12B-it-qat-w4a16-ct', true, 0),
  model('Qwen/Qwen2.5-Coder-14B-Instruct-AWQ', true, 0),
  model('Qwen/Qwen3-VL-8B-Thinking-FP8', true, 0),
];
const PAID = [
  model('o4-mini', false, 1.9),
  model('gpt-5.6-sol', false, 8),
  model('gpt-6-astra', false, 20),
  model('anthropic/claude-haiku-4.5', false, 2),
  model('anthropic/claude-sonnet-5', false, 4),
  model('gpt-4o', false, 4.4),
  model('some-unpriced-model', false, null),
];
const ALL = [...ROGLY, ...PAID];

it('skips the failed desktop model even if pinned and applies the paid ceiling before routing',async()=>{
  const models=[model('text-second',true,0),...ALL];
  const settings={priceCeilings:{...DEFAULT_PRICE_CEILINGS,medium:3},overrides:{
    free:{plan:{profileId:ROGLY[0].profileId,model:ROGLY[0].model}},
    medium:{plan:{profileId:PAID[2].profileId,model:PAID[2].model}}
  }};
  const retry=await selectModel('org','plan','free',{models,settings,operatorPass:{exclude:[ROGLY[0].model],paid:false}});
  expect(retry.primary?.free).toBe(true);
  expect(retry.primary?.model).not.toBe(ROGLY[0].model);
  const paid=await selectModel('org','plan','medium',{models,settings,operatorPass:{exclude:[],paid:true}});
  expect(paid.primary?.free).toBe(false);
  expect(PAID.find(m=>m.model===paid.primary?.model)?.blendedPricePer1M).toBeLessThanOrEqual(3);
});

it('matches direct Claude pricing and prefers its credential across decimal and hyphen versions', () => {
  const row = { id: 'claude-sonnet-4.5', provider: 'anthropic', mode: 'chat', input: 3, output: 15, cacheRead: 0.3, variable: false, supportsReasoning: true };
  expect(findRegistryRow('claude-sonnet-4-5-20250929', 'anthropic', [row])).toEqual(row);
  expect(findRegistryRow('claude-sonnet-4-6', 'anthropic', [row])).toBeNull();
  expect(findRegistryRow('claude-sonnet-4-5:batch', 'anthropic', [row])).toBeNull();
  const direct = { ...model('claude-sonnet-4-5', false, 6, 'direct'), provider: 'anthropic', benchmark: { intelligence: 60, coding: 60, math: null, source: 'test' } };
  const routed = { ...direct, ...model('anthropic/claude-sonnet-4.5', false, 6, 'router'), provider: 'openrouter' };
  const pool = dedupeAcrossCredentials([routed, direct]);
  expect(pool[0].autoEligible).toBe(false);
  expect(selectFrom(pool, 'plan', 'medium', { low: 1.5, medium: 8, high: null }).primary?.profileId).toBe('direct');
});

const pick = (need: Need, level: CostLevel, models = ALL) => {
  const s = selectFrom(models, need, level);
  return { primary: s.primary?.model ?? null, fallback: s.fallback?.model ?? null };
};

const scored = (id: string, price: number, intelligence: number, coding: number) => ({ ...model(id, false, price), benchmark: { intelligence, coding, math: null, source: id } });
const SCORED = [
  scored('anthropic/claude-opus-5.5', 8, 58, 80),
  scored('anthropic/claude-fable-5.1', 20, 53, 82),
  scored('gpt-6-astra', 20, 52.7, 77),
  scored('gpt-6-sol', 4, 47.5, 60),
  scored('meta/muse-spark-1.3', 2, 48.1, 76),
  scored('xiaomi/mimo-v2.6-pro', 0.54, 46.3, 70),
  scored('gemini-3.8-flash', 1.5, 40.9, 75),
  scored('gpt-4o', 4.4, 30, 40),
  model('some-unpriced-model', false, null),
  model('unscored-model', false, 3),
];
const WITH_SCORES = [...ROGLY, ...SCORED];

describe('human-reviewed content performance', () => {
  const measured = (id: string, score: number, need: 'write' | 'review' = 'write') => ({ ...scored(id, 1, 20, 20), contentScores: [{ need, score, cases: 3, reviewedAt: new Date().toISOString() }] });
  it('uses measured writing quality ahead of the general benchmark for editorial synthesis', () => {
    const models = [...WITH_SCORES, measured('local-best-writer', 0.95)];
    expect(selectEditorialFrom(models, 'high').primary?.model).toBe('local-best-writer');
    expect(selectFrom(models, 'review', 'high').primary?.model).toBe('anthropic/claude-opus-5.5');
  });
  it('excludes critical factual failures and keeps free routing free', () => {
    const models = [...WITH_SCORES, measured('unreliable-writer', 0.4)];
    expect(selectEditorialFrom(models, 'high').primary?.model).not.toBe('unreliable-writer');
    expect(selectEditorialFrom(models, 'free').primary?.free).toBe(true);
    expect(selectEditorialFrom(models, 'free').backups).toEqual([]);
  });
  it('ignores stale or incomplete evaluations and honors the editorial price ceiling', () => {
    const old = measured('old-evaluation', 1); old.contentScores[0].reviewedAt = '2020-01-01T00:00:00Z';
    const partial = measured('incomplete-evaluation', 1); partial.contentScores[0].cases = 1;
    expect(selectEditorialFrom([...WITH_SCORES, old, partial], 'high').primary?.model).toBe('anthropic/claude-opus-5.5');
    expect(selectEditorialFrom(WITH_SCORES, 'low', { ...DEFAULT_PRICE_CEILINGS, low: 0.01 }).primary?.free).toBe(true);
  });
});

describe('automatic model selection', () => {
  it('Rogly: always the strongest free model that fits the job', () => {
    expect(pick('write', 'low').primary).toBe('google/gemma-4-12B-it-qat-w4a16-ct');
    expect(pick('utility', 'high').primary).toBe('google/gemma-4-12B-it-qat-w4a16-ct');
    expect(pick('code', 'low').primary).toBe('Qwen/Qwen2.5-Coder-14B-Instruct-AWQ');
    // Research is tool use and grounded answers: the general text model, not the coder.
    expect(pick('research', 'medium').primary).toBe('google/gemma-4-12B-it-qat-w4a16-ct');
    expect(pick('vision', 'low').primary).toBe('Qwen/Qwen3-VL-8B-Thinking-FP8');
  });

  it('each level plans with the best-scoring model under its price ceiling, from every provider', () => {
    expect(pick('plan', 'high', WITH_SCORES).primary).toBe('anthropic/claude-opus-5.5');
    expect(pick('plan', 'medium', WITH_SCORES).primary).toBe('meta/muse-spark-1.3');
    expect(pick('plan', 'low', WITH_SCORES).primary).toBe('xiaomi/mimo-v2.6-pro');
    expect(pick('review', 'low', WITH_SCORES).primary).toBe('xiaomi/mimo-v2.6-pro');
  });

  it('only benchmarked models take part once scores exist; unpriced models never do', () => {
    for (const need of ['plan', 'review', 'write', 'research', 'code'] as Need[]) {
      for (const level of ['low', 'medium', 'high'] as CostLevel[]) {
        const s = selectFrom(WITH_SCORES, need, level);
        for (const m of [s.primary?.model, s.fallback?.model]) {
          expect(m).not.toBe('some-unpriced-model');
          expect(m).not.toBe('unscored-model');
        }
      }
    }
  });

  it('low and medium keep the work on Rogly; medium retries on its paid pick, low never pays to retry', () => {
    expect(pick('write', 'low', WITH_SCORES)).toEqual({ primary: 'google/gemma-4-12B-it-qat-w4a16-ct', fallback: null });
    expect(pick('code', 'low', WITH_SCORES).fallback).toBeNull();
    expect(pick('write', 'medium', WITH_SCORES)).toEqual({ primary: 'google/gemma-4-12B-it-qat-w4a16-ct', fallback: 'meta/muse-spark-1.3' });
    expect(pick('code', 'medium', WITH_SCORES)).toEqual({ primary: 'Qwen/Qwen2.5-Coder-14B-Instruct-AWQ', fallback: 'meta/muse-spark-1.3' });
  });

  it('high: the best model under the high ceiling does the work, by the task’s score; utilities stay on Rogly', () => {
    // No high ceiling: the strongest model for each task, however much it costs per token.
    expect(pick('write', 'high', WITH_SCORES).primary).toBe('anthropic/claude-opus-5.5');
    expect(pick('research', 'high', WITH_SCORES).primary).toBe('anthropic/claude-opus-5.5');
    // Code ranks on the coding score: fable 82 beats opus 80 and muse 76.
    expect(pick('code', 'high', WITH_SCORES).primary).toBe('anthropic/claude-fable-5.1');
    expect(pick('utility', 'high', WITH_SCORES).primary).toBe('google/gemma-4-12B-it-qat-w4a16-ct');
  });

  it('high follows an edited high ceiling for the work as well as for planning', () => {
    const capped = { low: 1.5, medium: 5, high: 10 };
    expect(selectFrom(WITH_SCORES, 'code', 'high', capped).primary?.model).toBe('anthropic/claude-opus-5.5');
    expect(selectFrom(WITH_SCORES, 'plan', 'high', capped).primary?.model).toBe('anthropic/claude-opus-5.5');
    // The medium ceiling no longer limits High.
    expect(selectFrom(WITH_SCORES, 'code', 'high', { ...capped, medium: 1 }).primary?.model).toBe('anthropic/claude-opus-5.5');
  });

  it('uses edited ceilings, and the cheapest model when nothing fits under one', () => {
    const ceilings = { low: 0.1, medium: 25, high: null };
    expect(selectFrom(WITH_SCORES, 'plan', 'low', ceilings).primary?.model).toBe('xiaomi/mimo-v2.6-pro');
    expect(selectFrom(WITH_SCORES, 'plan', 'medium', ceilings).primary?.model).toBe('anthropic/claude-opus-5.5');
  });

  it('without benchmark scores, plans with the priciest reasoning model the level can afford', () => {
    expect(pick('plan', 'high').primary).toBe('gpt-6-astra');
    // Reasoning models are preferred for planning; o4-mini is the only one under the medium ceiling.
    expect(pick('plan', 'medium').primary).toBe('o4-mini');
  });

  it('falls back to Rogly when no paid credential exists, and to paid when Rogly is missing', () => {
    expect(pick('plan', 'high', ROGLY).primary).not.toBeNull();
    expect(pick('write', 'low', PAID).primary).not.toBeNull();
    expect(pick('vision', 'low', PAID).primary).toBe('gpt-4o');
  });
});

describe('catalog normalisation', () => {
  it('normalises provider quirks and filters non-chat and legacy models from automatic selection', async () => {
    const { normalizeModelId, isTextChatModel, describeModel } = await import('./catalog');
    expect(normalizeModelId('models/gemini-3.1-pro-preview')).toBe('gemini-3.1-pro-preview');
    expect(normalizeModelId('gpt-5-2025-08-07')).toBe('gpt-5');
    expect(isTextChatModel('models/gemini-2.5-flash-preview-tts')).toBe(false);
    expect(isTextChatModel('gpt-4o-mini-transcribe')).toBe(false);
    expect(isTextChatModel('models/veo-3.1-generate-preview')).toBe(false);
    expect(isTextChatModel('gpt-5.2')).toBe(true);

    const rows = [
      { id: 'gemini/gemini-3.1-pro-preview', provider: 'gemini', mode: 'chat', input: 2, output: 12, cacheRead: null, variable: false, supportsReasoning: true },
      { id: 'gpt-4', provider: 'openai', mode: 'chat', input: 30, output: 60, cacheRead: null, variable: false, supportsTools: true },
      { id: 'gpt-5.2', provider: 'openai', mode: 'chat', input: 1.25, output: 10, cacheRead: null, variable: false, supportsReasoning: true, supportsTools: true },
      { id: 'gpt-5-pro', provider: 'openai', mode: 'chat', input: 15, output: 120, cacheRead: null, variable: false, supportsReasoning: true },
    ];
    const gemini = describeModel('models/gemini-3.1-pro-preview', 'google', false, rows);
    expect(gemini).toMatchObject({ blendedPricePer1M: 4.5, autoEligible: true });
    expect(gemini.strengths).toContain('reasoning');
    expect(describeModel('gpt-5.2', 'openai', false, rows)).toMatchObject({ autoEligible: true, strengths: expect.arrayContaining(['reasoning']) });
    expect(describeModel('gpt-4', 'openai', false, rows).autoEligible).toBe(false);
    expect(describeModel('gpt-5-pro', 'openai', false, rows).autoEligible).toBe(false);
    expect(describeModel('mystery-model', 'openai', false, rows).autoEligible).toBe(false);
    const latestRows = [{ id: 'chat-latest', provider: 'openai', mode: 'chat', input: 5, output: 15, cacheRead: null, variable: false, supportsTools: true }];
    expect(describeModel('chat-latest', 'openai', false, latestRows).autoEligible).toBe(false);
  });

  it('dated snapshots of one model take a single rank', async () => {
    const { dedupeDatedVariants } = await import('./catalog');
    const out = dedupeDatedVariants([model('gpt-5.5', false, 11), model('gpt-5.5-2026-04-23', false, 11), model('gpt-5-2025-08-07', false, 3), model('gpt-5-2025-10-01', false, 3)]);
    expect(out.filter((m) => m.autoEligible).map((m) => m.model)).toEqual(['gpt-5.5', 'gpt-5-2025-10-01']);
  });
});

describe('one rank per model across credentials', () => {
  it('prefers the direct credential over an aggregator for the same model, and drops router pseudo-models', async () => {
    const { dedupeAcrossCredentials, describeModel } = await import('./catalog');
    const direct = model('gpt-6-astra', false, 20, 'openai-key');
    const viaRouter = { ...model('openai/gpt-6-astra', false, 18, 'openrouter-key'), provider: 'openrouter' };
    const claude = { ...model('anthropic/claude-opus-5.5', false, 8, 'openrouter-key'), provider: 'openrouter' };
    const out = dedupeAcrossCredentials([viaRouter, direct, claude]);
    expect(out.filter((m) => m.autoEligible).map((m) => m.model)).toEqual(['gpt-6-astra', 'anthropic/claude-opus-5.5']);
    const rows = [{ id: 'openrouter/auto', provider: 'openrouter', mode: 'chat', input: 1, output: 1, cacheRead: null, variable: false, supportsTools: true }];
    expect(describeModel('openrouter/auto', 'openrouter', false, rows).autoEligible).toBe(false);
  });
});

describe('benchmark ranking', () => {
  it('matches provider ids to leaderboard entries regardless of word order, prefixes, dates and run settings', async () => {
    const { modelKey, matchBenchmark, parseBenchmarkResponse } = await import('./benchmarks');
    expect(modelKey('anthropic/claude-sonnet-4.5')).toBe(modelKey('claude-4-5-sonnet-thinking'));
    expect(modelKey('models/gemini-3.1-pro-preview')).toBe(modelKey('gemini-3-1-pro'));
    expect(modelKey('gpt-5-2025-08-07')).toBe(modelKey('gpt-5-high'));
    expect(modelKey('gpt-5-mini')).not.toBe(modelKey('gpt-5'));

    const rows = parseBenchmarkResponse({
      data: [
        { slug: 'gpt-5', name: 'GPT-5 (high)', model_creator: { name: 'OpenAI' }, evaluations: { artificial_analysis_intelligence_index: 68, artificial_analysis_coding_index: 55 } },
        { slug: 'gpt-5-minimal', name: 'GPT-5 (minimal)', model_creator: { name: 'OpenAI' }, evaluations: { artificial_analysis_intelligence_index: 44 } },
        { slug: 'claude-4-5-sonnet-thinking', name: 'Claude 4.5 Sonnet', model_creator: { name: 'Anthropic' }, evaluations: { artificial_analysis_intelligence_index: 63, artificial_analysis_coding_index: 60 } },
        { name: 'no slug' },
      ],
    });
    expect(rows).toHaveLength(3);
    expect(matchBenchmark('gpt-5-2025-08-07', rows)).toMatchObject({ intelligence: 68, coding: 55, source: 'gpt-5' });
    expect(matchBenchmark('anthropic/claude-sonnet-4.5', rows)).toMatchObject({ intelligence: 63, coding: 60 });
    expect(matchBenchmark('gpt-5-mini', rows)).toBeNull();
  });
});

describe('short list', () => {
  it('keeps free models and each credential’s strongest scored models, dropping the long tail', async () => {
    const { shortlistModels } = await import('./catalog');
    const scored = (id: string, intelligence: number, coding: number) => ({ ...model(id, false, 1, 'router'), benchmark: { intelligence, coding, math: null, source: id } });
    const many = Array.from({ length: 12 }, (_, i) => scored(`m-${i}`, 50 - i, i === 11 ? 99 : 40 - i));
    const out = shortlistModels([...ROGLY, ...many, model('unscored-x', false, 1, 'router')]).map((m) => m.model);
    expect(out).toEqual(expect.arrayContaining(ROGLY.map((m) => m.model)));
    expect(out).toEqual(expect.arrayContaining(['m-0', 'm-5', 'm-11']));
    expect(out).not.toContain('m-8');
    expect(out).not.toContain('unscored-x');
    expect(out).toHaveLength(3 + 6 + 1);
  });
});

const measured = (m: AvailableModel, partial: { json: number; routing: number; tools: number; grounded: number; code?: number }, tools = true): AvailableModel => {
  const scores = { code: partial.tools, ...partial };
  return {
  ...m,
  checks: { status: 'done', checkedAt: '2026-09-28T00:00:00.000Z', supports: { jsonSchema: true, jsonObject: true, tools }, scores, overall: (scores.json + scores.routing + scores.tools + scores.grounded + scores.code) / 5, avgLatencyMs: 900, notes: [], error: null, toolMode: 'native' },
  };
};

describe('free models ranked by Nucleas checks', () => {
  const [gemma, coder, vl] = ROGLY;
  it('allows only checked, grounded, independent free reviewers for budget recovery',async()=>{
    const good=measured(gemma,{json:1,routing:.95,tools:.9,grounded:.9});
    const weak=measured(coder,{json:1,routing:1,tools:1,grounded:.6});
    expect(qualifiedFreeDecision(good,'review')).toBe(true);
    for(const model of [gemma,weak,{...good,free:false},{...good,benched:{profileId:good.profileId,model:null,httpStatus:429,message:'Wait',until:new Date(Date.now()+10000).toISOString(),failureCount:1,category:'rate_limit' as const}}])expect(qualifiedFreeDecision(model,'review')).toBe(false);
    const options={models:[good,weak],settings:{overrides:{},priceCeilings:DEFAULT_PRICE_CEILINGS}};
    expect((await selectModel('org','review','free',{...options,decisionRecovery:[good.model]})).primary).toBeFalsy();
    expect((await selectModel('org','review','free',{...options,decisionRecovery:[]})).primary?.model).toBe(good.model);
  });
  it('weights the checks by the kind of work', () => {
    const m = measured(gemma, { json: 1, routing: 0.5, tools: 0, grounded: 1 });
    expect(checkScore(m, 'code')).toBeCloseTo(0.25);
    expect(checkScore(m, 'utility')).toBeCloseTo(0.75);
    expect(checkScore(m, 'write')).toBeCloseTo(1);
    expect(checkScore(gemma, 'write')).toBeNull();
  });

  it('keeps the vision specialist out of utilities and drops text models that failed', () => {
    const models = [measured(gemma, { json: 0.2, routing: 0.2, tools: 0, grounded: 0.3 }), coder, measured(vl, { json: 1, routing: 1, tools: 1, grounded: 1 })];
    expect(pick('utility', 'low', models).primary).toBe(coder.model);
    // Unmeasured beats measured-and-failed.
    const twoLeft = [measured(gemma, { json: 0.2, routing: 0.2, tools: 0, grounded: 0.3 }), coder];
    expect(pick('write', 'low', twoLeft).primary).toBe(coder.model);
  });

  it('picks the research model by its research checks, not by a coder tag', () => {
    // The checks measured for this install: Gemma is stronger on tools and grounded answers, the coder on code.
    const models = [
      measured(gemma, { json: 1, routing: 1, tools: 1, grounded: 0.83, code: 1 }),
      measured(coder, { json: 1, routing: 0.92, tools: 0.83, grounded: 0.67, code: 1 }),
      measured(vl, { json: 0.88, routing: 0.92, tools: 0.83, grounded: 1, code: 0.33 }),
    ];
    expect(checkScore(models[0], 'research')!).toBeGreaterThan(checkScore(models[1], 'research')!);
    for (const level of ['free', 'low', 'medium'] as const) expect(pick('research', level, models).primary).toBe(gemma.model);
    // The vision specialist stays out of text research even though it scores well on grounded answers.
    expect(pick('research', 'low', models).primary).not.toBe(vl.model);
    // Code is still given to the coding model.
    expect(pick('code', 'low', models).primary).toBe(coder.model);
  });

  it('skips models whose host refused tool calls for tool-driven work', () => {
    const models = [gemma, measured(coder, { json: 1, routing: 1, tools: 0, grounded: 1 }, false), vl];
    expect([gemma.model, vl.model]).toContain(pick('code', 'low', models).primary);
  });

  it('does not route to a model whose latest check failed, even when its old score is highest', () => {
    const unavailable = measured(vl, { json: 1, routing: 1, tools: 1, grounded: 1 });
    unavailable.checks = { ...unavailable.checks!, status: 'failed', error: 'unavailable (504)' };
    const models = [measured(gemma, { json: 1, routing: 1, tools: 1, grounded: 0.83, code: 0.67 }), coder, unavailable];
    expect(pick('plan', 'free', models).primary).toBe(gemma.model);
  });

  it('reserves the vision specialist for vision when healthy text models are available', () => {
    const models = [measured(gemma, { json: 1, routing: 1, tools: 1, grounded: 0.83, code: 0.67 }), measured(vl, { json: 1, routing: 1, tools: 1, grounded: 1 })];
    expect(pick('plan', 'free', models).primary).toBe(gemma.model);
    expect(pick('vision', 'free', models).primary).toBe(vl.model);
  });
});

describe('free level', () => {
  it('uses only Rogly for every need, with no paid fallback, even when paid models would win', () => {
    for (const need of ['plan', 'review', 'code', 'research', 'write', 'utility'] as const) {
      const s = selectFrom(WITH_SCORES, need, 'free');
      expect(s.primary?.free).toBe(true);
      expect(s.fallback).toBeNull();
    }
    expect(selectFrom(PAID, 'plan', 'free').primary).toBeNull();
  });
});

describe('per-level model choices', () => {
  it('temporarily skips a pinned credential during its cooldown', async () => {
    const blocked = { ...PAID[0], autoEligible: false, benched: { profileId: 'paid', model: null, httpStatus: 402, message: 'Out of credits', until: new Date(Date.now() + 3600000).toISOString(), failureCount: 1, category: 'credentials' } };
    const result = await selectModel('org', 'plan', 'medium', { models: [blocked, ...ROGLY], settings: { priceCeilings: DEFAULT_PRICE_CEILINGS, overrides: { medium: { plan: { profileId: blocked.profileId, model: blocked.model } } } } });
    expect(result.source).not.toBe('pinned');
    expect(result.primary?.model).not.toBe(blocked.model);
  });
  const gemma = { profileId: 'rogly', model: 'google/gemma-4-12B-it-qat-w4a16-ct' };
  const settings = (doc: Parameters<typeof mergeOverrides>[0]) => ({ priceCeilings: DEFAULT_PRICE_CEILINGS, overrides: mergeOverrides(doc) });

  it('applies a choice only at the level it was made for', async () => {
    const s = settings({ overrides: { medium: { research: gemma } } });
    const medium = await selectModel('org', 'research', 'medium', { models: ALL, settings: s });
    expect(medium).toMatchObject({ source: 'pinned', primary: { model: gemma.model } });
    const high = await selectModel('org', 'research', 'high', { models: ALL, settings: s });
    expect(high.source).toBe('auto');
    expect(high.primary?.free).toBe(false);
  });

  it('treats a legacy all-levels choice as a choice at each level until one level is cleared', async () => {
    const legacy = settings({ pins: { research: gemma } });
    expect((await selectModel('org', 'research', 'high', { models: ALL, settings: legacy })).source).toBe('pinned');
    const cleared = settings({ pins: { research: gemma }, overrides: { high: { research: null } } });
    expect((await selectModel('org', 'research', 'high', { models: ALL, settings: cleared })).source).toBe('auto');
    expect((await selectModel('org', 'research', 'low', { models: ALL, settings: cleared })).source).toBe('pinned');
  });

  it('lets an explicit choice at a level beat a legacy one', () => {
    const merged = mergeOverrides({ pins: { write: gemma }, overrides: { low: { write: { profileId: 'paid', model: 'o4-mini' } } } });
    expect(merged.low?.write).toEqual({ profileId: 'paid', model: 'o4-mini' });
    expect(merged.medium?.write).toEqual(gemma);
  });

  it('ignores a paid choice at the Free level', async () => {
    const s = settings({ overrides: { free: { write: { profileId: 'paid', model: 'o4-mini' } } } });
    const free = await selectModel('org', 'write', 'free', { models: ALL, settings: s });
    expect(free.source).toBe('auto');
    expect(free.primary?.free).toBe(true);
  });
});

describe('why a model is not auto-ranked', () => {
  it('says so in plain words and leaves eligible and free models without a reason', () => {
    expect(describeModel('anthropic/claude-sonnet-5', 'openrouter', false, []).excludedReason).toBeUndefined();
    expect(describeModel('anthropic/claude-sonnet-4.5', 'openrouter', false, []).excludedReason).toMatch(/No price on file/);
    expect(describeModel('some/free-model', 'custom', true, []).excludedReason).toBeUndefined();
  });

  it('explains a duplicate left out in favor of the direct credential', () => {
    const direct = model('claude-sonnet-5', false, 4, 'anthropic-direct');
    const viaRouter = { ...model('anthropic/claude-sonnet-5', false, 4, 'openrouter-key'), provider: 'openrouter' };
    const out = dedupeAcrossCredentials([viaRouter, direct]);
    expect(out.find((m) => m.profileId === 'openrouter-key')).toMatchObject({ autoEligible: false, excludedReason: expect.stringContaining('preferred credential') });
    expect(out.find((m) => m.profileId === 'anthropic-direct')?.excludedReason).toBeUndefined();
  });
});

describe('the best writer is picked at free, low and medium', () => {
  const [gemma, coder] = ROGLY;
  const withWriting = (m: AvailableModel, writing: number): AvailableModel => ({ ...m, checks: { ...m.checks!, scores: { ...m.checks!.scores, writing } } });

  it('weights the writing test over grounded answers, and falls back for models measured before it existed', () => {
    const base = measured(gemma, { json: 1, routing: 1, tools: 1, grounded: 0.5 });
    expect(checkScore(base, 'write')).toBeCloseTo(0.7 * 0.5 + 0.3);
    expect(checkScore(withWriting(base, 0.9), 'write')).toBeCloseTo(0.6 * 0.9 + 0.3 * 0.5 + 0.1);
  });

  it('chooses the stronger writer even when another model answers grounded questions better', () => {
    const grounded = withWriting(measured(gemma, { json: 1, routing: 1, tools: 1, grounded: 1 }), 0.4);
    const writer = withWriting(measured(coder, { json: 1, routing: 1, tools: 1, grounded: 0.8 }), 0.95);
    for (const level of ['free', 'low', 'medium'] as const) expect(pick('write', level, [grounded, writer]).primary).toBe(coder.model);
  });
});

describe('paid stand-ins for when a paid model fails', () => {
  it('includes every eligible account before additional models on the same account', () => {
    const accounts = [1, 2, 3, 4, 5].map(n => ({ ...scored(`model-${n}`, 1, 100 - n, 100 - n), profileId: `account-${n}`, strengths: ['reasoning', 'writing'] as AvailableModel['strengths'] }));
    const siblings = [1, 2, 3].map(n => ({ ...accounts[0], model: `sibling-${n}` }));
    const backups = backupsFrom([...accounts, ...siblings], 'plan', 'medium');
    expect(new Set(backups.slice(0, 5).map(b => b.profileId)).size).toBe(5);
  });
  it('lists the next best affordable paid models, strongest first, without the one already picked', () => {
    // High has no price ceiling by default, so every other capable paid model can stand in.
    const s = selectFrom(ALL, 'plan', 'high');
    const backups = s.backups ?? [];
    expect(backups.length).toBeGreaterThan(0);
    expect(backups.length).toBeLessThanOrEqual(MAX_BACKUPS);
    expect(backups.every((b) => !b.free)).toBe(true);
    expect(backups.map((b) => b.model)).not.toContain(s.primary?.model);
    const price = (id: string) => ALL.find((m) => m.model === id)!.blendedPricePer1M!;
    expect(backups.every((b) => price(b.model) > 0)).toBe(true);
    expect(new Set(backups.map((b) => b.model)).size).toBe(backups.length);
  });

  it('has none at the free level, and none that cost more per 1M tokens than the level allows', () => {
    expect(selectFrom(ALL, 'plan', 'free').backups).toEqual([]);
    const tight = { ...DEFAULT_PRICE_CEILINGS, low: 0.01 };
    const taken = selectFrom(ALL, 'plan', 'low', tight);
    expect(backupsFrom(ALL, 'plan', 'low', tight, [taken.primary])).toEqual([]);
    const price = (id: string) => ALL.find((m) => m.model === id)!.blendedPricePer1M!;
    for (const level of ['low', 'medium'] as const) {
      for (const need of ['plan', 'review', 'write', 'code'] as const) {
        expect(backupsFrom(ALL, need, level).every((b) => price(b.model) <= DEFAULT_PRICE_CEILINGS[level]!)).toBe(true);
      }
    }
  });
});
