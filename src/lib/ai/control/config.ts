import 'server-only';
import type { ClientSession } from 'mongoose';
import { GatewayError } from '@nucleas/ai-core/gateway';
import { digestValue } from '@nucleas/ai-core/digest';
import { readPlatformSettings, readBudgetSettings, fenceSettings, platformSettingsId, budgetSettingsId } from './settings';

export async function isAiPlanningEnabled(): Promise<boolean> {
  return (await readPlatformSettings()).value.planningEnabled;
}

/** Budget and dispatch gates every model call passes. */
export async function getPipelineInferencePolicy(
  organizationId: string,
  projectId: string,
  session?: ClientSession,
  options?: { requirePositiveReservation?: boolean }
) {
  const platform = await readPlatformSettings(session);
  const organization = await readBudgetSettings(organizationId, undefined, session);
  const project = await readBudgetSettings(organizationId, projectId, session);
  const settings = platform.value;
  if (organization.value.paused || project.value.paused) throw new GatewayError('configuration');
  if (!settings.remoteEnabled) throw new GatewayError('configuration');
  if (!settings.dispatchEnabled) throw new GatewayError('configuration');
  const organizationLimitMicros = Math.min(
    settings.organizationLimitMicros,
    organization.value.limitMicros ?? settings.organizationLimitMicros
  );
  const projectLimitMicros = Math.min(
    settings.projectLimitMicros,
    organizationLimitMicros,
    project.value.limitMicros ?? settings.projectLimitMicros
  );
  const requirePositiveReservation = options?.requirePositiveReservation !== false;
  if (
    requirePositiveReservation &&
    (settings.reservationMicros <= 0 || settings.reservationMicros > projectLimitMicros)
  ) {
    throw new GatewayError('configuration');
  }
  if (session) {
    await fenceSettings(platformSettingsId, platform.revision, session);
    await fenceSettings(budgetSettingsId(organizationId), organization.revision, session);
    await fenceSettings(budgetSettingsId(organizationId, projectId), project.revision, session);
  }
  const policy = {
    reservationMicros: Math.max(0, settings.reservationMicros),
    organizationLimitMicros,
    projectLimitMicros,
    noProviderFee: settings.noProviderFee,
    dailyRequestLimit: settings.dailyRequestLimit,
    minimumIntervalSeconds: settings.minimumIntervalSeconds,
    maxOutputTokens: settings.maxOutputTokens,
    revisions: [platform.revision, organization.revision, project.revision],
  };
  return { ...policy, digest: digestValue(policy) };
}
