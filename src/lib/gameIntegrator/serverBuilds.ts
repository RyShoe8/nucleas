import 'server-only';
import { Types } from 'mongoose';
import { loadCompanyViewer } from '@/lib/companies/companyProfile';
import { readEngineSettings } from '@/lib/ai/engine/select';
import { BuildRequest } from '@/lib/models/BuildRequest';
import { GameIntegratorSettings } from '@/lib/models/GameIntegrator';
import { secretFor } from '@/lib/roundups/sources';
import { siteCall } from './deps';
import type { RunResult } from './types';

/**
 * Dedicated servers, fully automated. When a run finds that a game ships a
 * dedicated server, it asks Building for the server recipe. With the company's
 * auto-confirm on, the plan is approved as soon as it passes review, the build
 * opens its pull request and merges when CI is green, and the site is told the
 * server is ready. Without auto-confirm the plan waits in Building for a person.
 */
export function serverBuildRequest(slug: string, title: string, detail: string, evidence?: string): string {
  return [
    `Add a PlayBound dedicated server recipe for ${title} (catalog slug \`${slug}\`).`,
    '',
    `What the Game integrator found: ${detail}.${evidence ? ` Sources: ${evidence}` : ''}`,
    '',
    'Follow docs/dedicated-server-game-checklist.md and the existing recipes in platform/game-host: download or build the server, its start command, ports, queries, saves and updates, with tests like the neighbouring recipes. The catalog entry already carries the ports in `integrations.dedicatedServer`; do not add the game to the hardcoded HOSTABLE_GAMES list. If a step cannot be met (for example the server files need a licensed account), stop and say exactly what is missing instead of guessing.',
  ].join('\n');
}

export async function queueServerBuild(settingsId: string, result: RunResult, title: string): Promise<string | null> {
  const step = result.steps.dedicatedServer;
  if (!result.slug || result.outcome !== 'done' || step?.status !== 'todo' || !/^Ships a dedicated server/.test(step.detail)) return null;
  const settings = await GameIntegratorSettings.findById(settingsId).lean();
  if (!settings) return null;
  const existing = await BuildRequest.findOne({ organizationId: settings.organizationId, 'gameIntegrator.slug': result.slug, status: { $nin: ['rejected', 'discarded', 'failed'] } }).select('_id').lean();
  if (existing) return String(existing._id);
  const viewer = await loadCompanyViewer(settings.userId);
  if (!viewer) return null;
  const { startCodeChange } = await import('@/lib/building/builds');
  const level = (await readEngineSettings(String(settings.organizationId))).defaultCostLevel;
  const started = await startCodeChange(viewer, {
    companyId: String(settings.companyId),
    request: serverBuildRequest(result.slug, title, step.detail, step.evidence),
    level,
    autoApprove: true,
    gameIntegrator: { settingsId, slug: result.slug },
  });
  return started.ok ? started.build.id : null;
}

/** After the recipe merges, tell the site so it offers hosting. Once per build. */
export async function notifyServerReady(buildId: string, pullRequestUrl: string): Promise<boolean> {
  const build = await BuildRequest.findOneAndUpdate(
    { _id: new Types.ObjectId(buildId), status: 'merged', 'gameIntegrator.slug': { $exists: true }, 'gameIntegrator.notifiedAt': { $exists: false } },
    { $set: { 'gameIntegrator.notifiedAt': new Date() } },
    { new: true },
  ).lean();
  if (!build?.gameIntegrator?.slug || !build.gameIntegrator.settingsId) return false;
  const settings = await GameIntegratorSettings.findById(build.gameIntegrator.settingsId).lean();
  const secret = settings ? secretFor(String(settings.companyId), `${settings.origin}/`) : undefined;
  if (!settings || !secret) return false;
  try {
    await siteCall(settings.origin, secret, 'POST', 'server_ready', {}, { slug: build.gameIntegrator.slug, evidence: pullRequestUrl });
    return true;
  } catch (error) {
    await BuildRequest.updateOne({ _id: build._id }, { $unset: { 'gameIntegrator.notifiedAt': 1 }, $push: { events: { at: new Date(), action: 'server_ready_failed', note: (error instanceof Error ? error.message : 'unknown').slice(0, 500) } } });
    return false;
  }
}
