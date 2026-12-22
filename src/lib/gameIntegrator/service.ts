import 'server-only';
import { Types } from 'mongoose';
import { z } from 'zod';
import { getCompanyProfile, isCompanyManager, type CompanyViewer } from '@/lib/companies/companyProfile';
import { GameIntegratorRun, GameIntegratorSettings } from '@/lib/models/GameIntegrator';
import { endpointFor, secretFor } from '@/lib/roundups/sources';
import { DEFAULT_RUN_BUDGET_MICROS } from './budget';
import { liveDeps } from './deps';
import { runGameIntegration } from './pipeline';
import { queueServerBuild } from './serverBuilds';
import { objectIdSchema } from '@nucleas/ai-contracts';

export class GameIntegratorError extends Error { constructor(message: string, public status = 400) { super(message); } }

export const actionSchema = z.discriminatedUnion('action', [
  z.object({ companyId: objectIdSchema, action: z.literal('enable'), capDollars: z.number().min(0.1).max(20).optional() }),
  z.object({ companyId: objectIdSchema, action: z.literal('disable') }),
  z.object({ companyId: objectIdSchema, action: z.literal('run_now') }),
]);

/** The site origin for a company, from its production domain. */
function originFor(domain?: string): string | null {
  const endpoint = endpointFor(domain);
  return endpoint ? new URL(endpoint).origin : null;
}

export async function integratorView(viewer: CompanyViewer, companyId: string) {
  const profile = await getCompanyProfile(viewer, companyId);
  if (!profile) throw new GameIntegratorError('Company not found.', 404);
  const scope = { organizationId: viewer.organizationId, companyId: new Types.ObjectId(companyId) };
  const [settings, runs] = await Promise.all([
    GameIntegratorSettings.findOne(scope).lean(),
    GameIntegratorRun.find(scope).sort({ createdAt: -1 }).limit(30).lean(),
  ]);
  const origin = originFor(profile.domain);
  const requirements: string[] = [];
  if (!origin) requirements.push('Set the company production domain to a public HTTPS domain.');
  if (origin && !secretFor(companyId, `${origin}/`)) requirements.push('The company publishing connection needs its signing secret.');
  return {
    settings: { enabled: settings?.enabled ?? false, capMicros: settings?.capMicros ?? DEFAULT_RUN_BUDGET_MICROS, origin: settings?.origin ?? origin, lastCheckedAt: settings?.lastCheckedAt?.toISOString() ?? null },
    runs: runs.map((r) => ({ id: String(r._id), slug: r.slug, outcome: r.outcome, costMicros: r.costMicros, summary: r.summary, error: r.error, finishedAt: r.finishedAt.toISOString() })),
    requirements,
    canManage: isCompanyManager(viewer),
  };
}

export async function mutateIntegrator(viewer: CompanyViewer, input: z.infer<typeof actionSchema>) {
  if (!isCompanyManager(viewer)) throw new GameIntegratorError('Only managers can change the Game integrator.', 403);
  const profile = await getCompanyProfile(viewer, input.companyId);
  if (!profile) throw new GameIntegratorError('Company not found.', 404);
  const scope = { organizationId: viewer.organizationId, companyId: new Types.ObjectId(input.companyId) };
  if (input.action === 'disable') {
    await GameIntegratorSettings.updateOne(scope, { $set: { enabled: false } });
    return { ok: true };
  }
  if (input.action === 'run_now') {
    const settings = await GameIntegratorSettings.findOne({ ...scope, enabled: true }).lean();
    if (!settings) throw new GameIntegratorError('Turn the Game integrator on first.', 409);
    return { ok: true, result: await runForSettings(String(settings._id)) };
  }
  const origin = originFor(profile.domain);
  if (!origin) throw new GameIntegratorError('Set the company production domain to a public HTTPS domain first.', 409);
  if (!secretFor(input.companyId, `${origin}/`)) throw new GameIntegratorError('The company publishing connection needs its signing secret.', 409);
  await GameIntegratorSettings.updateOne(scope, {
    $set: { enabled: true, userId: viewer.userId, origin, ...(input.capDollars ? { capMicros: Math.round(input.capDollars * 1_000_000) } : {}) },
    $setOnInsert: { lockedUntil: null },
  }, { upsert: true });
  return { ok: true };
}

/**
 * Take one queued game for one company. A lock keeps two cron ticks (or a
 * "Run now" press) from working the same company at once; the site's lease
 * keeps two workers off the same game regardless.
 */
export async function runForSettings(settingsId: string) {
  const now = new Date();
  const settings = await GameIntegratorSettings.findOneAndUpdate(
    { _id: settingsId, enabled: true, $or: [{ lockedUntil: null }, { lockedUntil: { $lt: now } }] },
    { $set: { lockedUntil: new Date(now.getTime() + 15 * 60_000), lastCheckedAt: now } },
    { returnDocument: 'after' },
  ).lean();
  if (!settings) return null;
  try {
    const companyId = String(settings.companyId);
    const secret = secretFor(companyId, `${settings.origin}/`);
    if (!secret) throw new Error('Signing secret missing.');
    const deps = liveDeps({ organizationId: String(settings.organizationId), userId: settings.userId, origin: settings.origin, secret });
    const result = await runGameIntegration(deps, { companyName: new URL(settings.origin).hostname.replace(/^www\./, ''), capMicros: settings.capMicros });
    if (result) {
      const buildId = await queueServerBuild(String(settings._id), result, result.title ?? result.slug ?? '').catch((error: unknown) => {
        console.error('[game-integrator] server build not queued', error instanceof Error ? error.message : 'unknown');
        return null;
      });
      if (buildId) result.summary += ' Dedicated server recipe queued in Code changes.';
      await GameIntegratorRun.create({
        organizationId: settings.organizationId, companyId: settings.companyId, remoteRunId: result.runId, slug: result.slug,
        outcome: result.outcome, costMicros: Math.round(result.costMicros), summary: result.summary.slice(0, 4000), error: result.error ?? null,
        startedAt: now, finishedAt: new Date(),
      });
    }
    return result;
  } finally {
    await GameIntegratorSettings.updateOne({ _id: settings._id }, { $set: { lockedUntil: null } });
  }
}

/** Cron: one game per enabled company per tick. */
export async function runDueIntegrations(limit = 2) {
  const enabled = await GameIntegratorSettings.find({ enabled: true }).sort({ lastCheckedAt: 1 }).limit(limit).select('_id').lean();
  const results = [];
  for (const s of enabled) {
    try { results.push(await runForSettings(String(s._id))); }
    catch (error) { console.error('[game-integrator] run failed', error instanceof Error ? error.message : 'unknown'); }
  }
  return results.filter(Boolean).length;
}
