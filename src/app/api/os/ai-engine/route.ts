import { allowanceRemaining, openAiPool } from '@/lib/ai/control/openAiSharedTokens';
import { after, NextRequest, NextResponse } from 'next/server';
import { Types } from 'mongoose';
import { attemptCompanyCredentialChat } from '@/lib/ai/companyChat';
import { assistantLedgerProjectId } from '@/lib/ai/company/assistantLedger';
import { AiRun } from '@/lib/models/AiControl';
import { enforceRateLimit } from '@/lib/security/rateLimit';
import User from '@/lib/models/User';
import { requireCompanyViewer } from '@/lib/companies/osRouteContext';
import { listAvailableModels, listMediaModels, removeModelFromList } from '@/lib/ai/engine/catalog';
import { AiModelCheck } from '@/lib/ai/engine/checkResults';
import { activeHealthIssues } from '@/lib/ai/engine/health';
import { cancelModelChecks, listModelChecks, queueModelChecks, runQueuedModelChecks } from '@/lib/ai/engine/modelChecks';
import { BENCHMARK_SOURCE, benchmarkRows, benchmarkStatus, mediaLeaderboards, saveBenchmarkKey } from '@/lib/ai/engine/benchmarks';
import { buildMediaRanking } from '@/lib/ai/engine/mediaRankings';
import { buildRanking } from '@/lib/ai/engine/rankings';
import { COST_LEVELS, NEED_LABELS, clearOverridesForModel, NEEDS, isCostLevel, isPriceCeiling, rankPaid, readEngineSettings, saveEngineSettings, selectModel, type CostLevel, type Need } from '@/lib/ai/engine/select';

export const dynamic = 'force-dynamic';
/** Model checks run after the response; each free model takes a minute or two. */
export const maxDuration = 300;

async function requireAdmin(request: NextRequest) {
  const viewer = await requireCompanyViewer(request);
  if (viewer instanceof NextResponse) return viewer;
  const user = await User.findById(viewer.userId).select('isAdmin').lean<{ isAdmin?: boolean }>();
  if (viewer.role !== 'Administrator' && !user?.isAdmin) {
    return NextResponse.json({ error: 'Only administrators can change the AI engine.' }, { status: 403 });
  }
  return viewer;
}

/** What the engine picks for every need at every cost level, plus the available models. ?refresh=1 re-reads provider catalogs. */
export async function GET(request: NextRequest) {
  const viewer = await requireAdmin(request);
  if (viewer instanceof NextResponse) return viewer;
  const org = String(viewer.organizationId);
  const models = await listAvailableModels({ force: request.nextUrl.searchParams.get('refresh') === '1' });
  const settings = await readEngineSettings(org);
  const refresh = request.nextUrl.searchParams.get('refresh') === '1';
  const leaderboard = await benchmarkRows(false).catch(() => []);
  const [media, mediaModels] = await Promise.all([
    mediaLeaderboards(refresh).catch(() => ({ image: [], video: [], error: 'Could not load the image and video leaderboards.', fetchedAt: null })),
    listMediaModels({ force: refresh }).catch(() => []),
  ]);
  const rankingFor = (need: 'plan' | 'code') => buildRanking({ paid: rankPaid(models, need).filter((m) => m.autoEligible), local: models.filter((m) => m.free), scores: leaderboard, need });
  const rankings = { plan: rankingFor('plan'), code: rankingFor('code') };
  const rankedKeys = new Set(
    models
      .filter((m) => rankings.plan.concat(rankings.code).some((r) => r.model === m.model && r.profileLabel === m.profileLabel))
      .map((m) => `${m.profileId}::${m.model}`)
  );
  const needs = await Promise.all(
    NEEDS.map(async (need) => ({
      need,
      ...NEED_LABELS[need],
      overrides: Object.fromEntries(COST_LEVELS.map((level) => [level, settings.overrides[level]?.[need] ?? null])),
      picks: Object.fromEntries(
        await Promise.all(COST_LEVELS.map(async (level) => [level, await selectModel(org, need, level, { models, settings })] as const))
      ),
    }))
  );
  return NextResponse.json(
    {
      sharedProfiles: [...new Map(models.filter(m => m.provider === 'openai' && openAiPool(m.model)).map(m => [m.profileId, { id: m.profileId, label: m.profileLabel }])).values()],
      sharedProfile: settings.sharedProfile,
      sharedFrom: settings.sharedFrom,
      sharedRemaining: settings.sharedProfile ? await allowanceRemaining().catch(() => null) : null,
      defaultCostLevel: settings.defaultCostLevel,
      priceCeilings: settings.priceCeilings,
      benchmarks: { ...(await benchmarkStatus()), source: BENCHMARK_SOURCE },
      health: (await activeHealthIssues()).map((h) => ({
        ...h,
        profileLabel: models.find((m) => m.profileId === h.profileId)?.profileLabel ?? 'Credential',
      })),
      needs,
      editorial: Object.fromEntries(await Promise.all(COST_LEVELS.map(async level => [level, await selectModel(org, 'write', level, { models, settings, editorial: true })]))),
      // Checks for models no longer on any list (removed, or dropped by the host) are left out.
      checks: (await listModelChecks()).filter((c) => models.some((m) => m.profileId === c.profileId && m.model === c.model)).map((c) => ({ ...c, profileLabel: models.find((m) => m.profileId === c.profileId)?.profileLabel ?? 'Credential' })),
      rankings,
      mediaRankings: {
        image: buildMediaRanking({ rows: media.image, available: mediaModels.filter((m) => m.kind === 'image') }),
        video: buildMediaRanking({ rows: media.video, available: mediaModels.filter((m) => m.kind === 'video') }),
        error: media.error,
        fetchedAt: media.fetchedAt,
      },
      // Everything the credentials list: the chooser shows a provider's full list, and the search explains each model's status.
      models: models
        .filter((m) => m.free || m.autoEligible || m.excludedReason !== 'Not a text chat model')
        .map((m) => ({
          profileId: m.profileId,
          profileLabel: m.profileLabel,
          model: m.model,
          free: m.free,
          strengths: m.strengths,
          price: m.blendedPricePer1M,
          benchmark: m.benchmark,
          status: m.free || m.autoEligible ? (rankedKeys.has(`${m.profileId}::${m.model}`) ? 'ranked' : 'eligible') : 'excluded',
          reason: m.excludedReason ?? null,
          routing: needs.filter(n => n.need === 'plan' || n.need === 'review').map(n => {
            const pick = n.picks[settings.defaultCostLevel];
            const selected = pick.primary?.profileId === m.profileId && pick.primary?.model === m.model;
            const ceiling = settings.defaultCostLevel === 'free' ? 0 : settings.priceCeilings[settings.defaultCostLevel];
            const reason = selected ? 'Selected' : !m.autoEligible ? m.excludedReason : !m.free && settings.defaultCostLevel === 'free' ? 'Free level excludes paid models' : !m.free && ceiling !== null && m.blendedPricePer1M !== null && m.blendedPricePer1M > ceiling ? `Above the $${ceiling}/1M ceiling` : pick.primary ? `${pick.source === 'pinned' ? 'Override selects' : 'Automatic ranking selects'} ${pick.primary.model} via ${pick.primary.label}` : 'No eligible route';
            return `${n.label} (${settings.defaultCostLevel}): ${reason ?? 'Not selected'}`;
          }),
        })),
    },
    { headers: { 'Cache-Control': 'no-store' } }
  );
}

/** Set the org default cost level or price ceilings, choose or clear the model for a need at one level, or set/remove the benchmark API key. */
export async function PUT(request: NextRequest) {
  const viewer = await requireAdmin(request);
  if (viewer instanceof NextResponse) return viewer;
  const body = (await request.json().catch(() => ({}))) as { sharedProfile?: unknown; defaultCostLevel?: unknown; override?: { level?: unknown; need?: unknown; profileId?: unknown; model?: unknown }; clearOverride?: { level?: unknown; need?: unknown }; clearAll?: { level?: unknown } | true; benchmarkApiKey?: unknown; priceCeilings?: unknown };
  if ('benchmarkApiKey' in body) {
    const key = typeof body.benchmarkApiKey === 'string' && body.benchmarkApiKey.trim() ? body.benchmarkApiKey : null;
    const saved = await saveBenchmarkKey(key);
    if (!saved.ok) return NextResponse.json({ error: saved.error }, { status: 400 });
    return NextResponse.json({ ok: true });
  }
  const need = (v: unknown): Need | undefined => ((NEEDS as readonly string[]).includes(String(v)) ? (v as Need) : undefined);
  const result = await saveEngineSettings(
    String(viewer.organizationId),
    {
      sharedProfile: typeof body.sharedProfile === 'string' ? body.sharedProfile : undefined,
      defaultCostLevel: isCostLevel(body.defaultCostLevel) ? body.defaultCostLevel : undefined,
      priceCeilings:
        body.priceCeilings && typeof body.priceCeilings === 'object'
          ? Object.fromEntries(Object.entries(body.priceCeilings as Record<string, unknown>).filter(([level, v]) => isCostLevel(level) && isPriceCeiling(v)))
          : undefined,
      override:
        body.override && need(body.override.need) && isCostLevel(body.override.level) && typeof body.override.profileId === 'string' && typeof body.override.model === 'string'
          ? { level: body.override.level, need: need(body.override.need)!, profileId: body.override.profileId, model: body.override.model }
          : null,
      clearAll:
        body.clearAll === true || (body.clearAll && typeof body.clearAll === 'object')
          ? isCostLevel((body.clearAll as { level?: unknown }).level)
            ? { level: (body.clearAll as { level: CostLevel }).level }
            : {}
          : null,
      clearOverride:
        body.clearOverride && need(body.clearOverride.need) && isCostLevel(body.clearOverride.level)
          ? { level: body.clearOverride.level, need: need(body.clearOverride.need)! }
          : null,
    },
    viewer.userId
  );
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: 400 });
  return NextResponse.json({ ok: true });
}

/** Measure every free model now (Nucleas's own checks; runs in the background), test one model, or remove a model from the list. */
export async function POST(request: NextRequest) {
  const viewer = await requireAdmin(request);
  if (viewer instanceof NextResponse) return viewer;
  const body = (await request.json().catch(() => ({}))) as { action?: unknown; profileId?: unknown; model?: unknown };
  if (body.action === 'test_model') {
    const limited = enforceRateLimit({ key: `ai-model-test:${viewer.organizationId}:${viewer.userId}`, limit: 5, windowMs: 60_000 });
    if (limited) return limited;
    if (typeof body.profileId !== 'string' || !Types.ObjectId.isValid(body.profileId) || typeof body.model !== 'string' || body.model.length > 200) return NextResponse.json({ error: 'Select a valid credential and model.' }, { status: 400 });
    const models = await listAvailableModels();
    const model = models.find(m => m.profileId === body.profileId && m.model === body.model);
    if (!model) return NextResponse.json({ error: 'This enabled credential does not list that model. Refresh model lists first.' }, { status: 400 });
    const org = String(viewer.organizationId);
    const turn = await attemptCompanyCredentialChat({ organizationId: org, userId: viewer.userId, projectId: assistantLedgerProjectId(org),
      modelProfileId: model.profileId, model: model.model, systemPrompt: 'Connection check. Reply with exactly: Nucleas connection verified.',
      userText: 'Confirm this connection.', priorTurns: [], forcePlain: true, includeRepoTools: false, includeImageTool: false,
      disableLookupAssist: true, standIn: false, stopOnUpstreamFailure: true, maxOutputTokensOverride: 256, signal: AbortSignal.timeout(90_000) });
    const run = turn.runId && Types.ObjectId.isValid(turn.runId) ? await AiRun.findOne({ _id: turn.runId, organizationId: org, createdByUserId: new Types.ObjectId(viewer.userId) }).select('modelCalls').lean() : null;
    const receipts = run?.modelCalls ?? [];
    return NextResponse.json({ ok: turn.role === 'assistant' && receipts.some(r => r.state === 'validated'),
      message: turn.role === 'assistant' ? 'Model answered. Inspect the actual destination and reported model below.' : turn.text,
      modelCalls: receipts, costMicros: turn.costMicros ?? null, runId: turn.runId ?? null });
  }
  if (body.action === 'remove_model') {
    if (typeof body.profileId !== 'string' || !Types.ObjectId.isValid(body.profileId) || typeof body.model !== 'string' || !body.model || body.model.length > 200) return NextResponse.json({ error: 'Select a valid credential and model.' }, { status: 400 });
    if (!(await removeModelFromList(body.profileId, body.model))) return NextResponse.json({ error: 'That credential no longer exists.' }, { status: 404 });
    await AiModelCheck.deleteMany({ profileId: new Types.ObjectId(body.profileId), model: body.model });
    const cleared = await clearOverridesForModel(body.profileId, body.model);
    const mine = cleared.filter((c) => c.organizationId === String(viewer.organizationId));
    return NextResponse.json({ ok: true, clearedChoices: mine.map((c) => `${NEED_LABELS[c.need].label} (${c.level})`) });
  }
  if (body.action === 'cancel_checks') return NextResponse.json({ ok: true, cancelled: await cancelModelChecks() });
  if (body.action !== 'run_checks') return NextResponse.json({ error: 'Unknown action.' }, { status: 400 });
  const queued = await queueModelChecks();
  if (queued === 0) return NextResponse.json({ error: 'No free models are available to check.' }, { status: 400 });
  after(() => runQueuedModelChecks({ budgetMs: 270_000 }).catch((error) => console.error('[ai-engine] model checks failed', error instanceof Error ? error.message : 'unknown')));
  return NextResponse.json({ ok: true, queued });
}
