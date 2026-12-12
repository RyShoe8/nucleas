import 'server-only';
import { AiModelHealth } from '../engine/health';
import { openAiPool, sharedTokenFetch } from '../control/openAiSharedTokens';
import type { GatewayConfiguration } from '@nucleas/ai-core/gateway';
import { GatewayError, validateGatewayConfiguration } from '@nucleas/ai-core/gateway';
import { decryptModelSecret } from '@/lib/ai/modelSecrets';
import { isFreeCredential } from '@/lib/ai/rolePipeline/modelMeta';
import {
  isOrcaRouterFreeModel,
  cleanedCompanyLabel,
  companyDisplayName,
  isModelAllowedForProvider,
} from '@/lib/ai/rolePipeline/providerCatalog';
import { AiModelProfile } from '@/lib/models/AiModelProfile';
import { isModelListedForProfile } from '@/lib/ai/engine/catalog';
import mongoose, { Types } from 'mongoose';
import { AiModelCheck } from '@/lib/ai/engine/checkResults';

export function mapModelProfilePublic(row: {
  _id: { toString(): string };
  key: string;
  label: string;
  provider?: string;
  tier: string;
  protocol: string;
  endpoint: string;
  model?: string | null;
  secretLast4: string;
  enabled: boolean;
  manualBalanceMicros?: number | null;
  manualBalanceUpdatedAt?: Date | null;
  updatedAt?: Date;
  createdAt?: Date;
}) {
  const provider = row.provider ?? 'custom';
  return {
    id: String(row._id),
    key: row.key,
    label: companyDisplayName({ label: row.label, provider }),
    provider,
    tier: row.tier,
    protocol: row.protocol,
    endpoint: row.endpoint,
    model: row.model ?? '',
    secretConfigured: true,
    secretLast4: row.secretLast4,
    enabled: row.enabled,
    manualBalanceMicros: row.manualBalanceMicros ?? null,
    manualBalanceUpdatedAt: row.manualBalanceUpdatedAt
      ? new Date(row.manualBalanceUpdatedAt).toISOString()
      : null,
    updatedAt: row.updatedAt?.toISOString?.() ?? null,
    createdAt: row.createdAt?.toISOString?.() ?? null,
  };
}

/** Persist company-only labels for legacy "Company · Model" rows (idempotent). */
export async function normalizeLegacyCredentialLabels(
  rows: Array<{ _id: { toString(): string }; label: string; provider?: string | null }>
): Promise<void> {
  const ops = rows.flatMap((row) => {
    const next = cleanedCompanyLabel(row);
    if (!next) return [];
    row.label = next;
    return [
      AiModelProfile.updateOne({ _id: row._id }, { $set: { label: next } }).catch(() => undefined),
    ];
  });
  if (ops.length) await Promise.all(ops);
}

/** Resolve an enabled company credential into a gateway config for a chosen model. */
export async function gatewayFromModelProfile(
  profileId: string,
  modelOverride?: string
): Promise<{
  gateway: GatewayConfiguration;
  profile: { id: string; label: string; tier: string; model: string; provider: string };
}> {
  if (!Types.ObjectId.isValid(profileId)) throw new GatewayError('configuration');
  const row = await AiModelProfile.findById(profileId)
    .select('label provider tier protocol endpoint model secretCiphertext enabled')
    .maxTimeMS(3000)
    .lean();
  if (!row || !row.enabled) throw new GatewayError('configuration');
  const model = (modelOverride?.trim() || row.model || '').trim();
  if (!model) throw new GatewayError('configuration');
  const provider = row.provider ?? 'custom';
  // OrcaRouter keys are only ever used for its free models, so nothing is billed.
  if (provider === 'orcarouter' && !isOrcaRouterFreeModel(model)) throw new GatewayError('configuration');
  // The paid OrcaRouter entry never calls free ids; those belong to the free entry and its limits.
  if (provider === 'orcarouter_paid' && isOrcaRouterFreeModel(model)) throw new GatewayError('configuration');
  // A model is callable when it is in the curated catalog or the provider currently lists it.
  if (!isModelAllowedForProvider(provider, model) && !(await isModelListedForProfile(String(row._id), model))) {
    throw new GatewayError('configuration');
  }

  let bearerToken: string;
  try {
    bearerToken = decryptModelSecret(row.secretCiphertext);
  } catch {
    throw new GatewayError('credentials');
  }
  if (!bearerToken.trim()) throw new GatewayError('credentials');
  const free = isFreeCredential({ provider, tier: row.tier, model });
  const gateway: GatewayConfiguration = {
    endpoint: row.endpoint,
    ...(provider === 'openai' && openAiPool(model.replace(/-\d{4}-\d{2}-\d{2}$/, '')) ? { fetcher: sharedTokenFetch(false) } : {}),
    model,
    protocol: 'openai-chat',
    bearerToken,
    // Cold local hosts and long plan drafts from paid models both exceed 60s; the schema allows up to 120s.
    timeoutMs: 120000,
    // LiteLLM/vLLM deployments commonly sit behind nginx with a 60s read timeout. Streaming sends
    // incremental bytes while a local model works, matching Rogly's documented client example and
    // preventing nginx from terminating a healthy long generation before Nucleas's idle timeout.
    stream: free,
    // Claude caches prompts on request: through OpenRouter, and through Anthropic's own API (the gateway calls it in
    // its native format, since the OpenAI-format endpoint ignores caching).
    ...(!free && ((/(^|\.)openrouter\.ai$/i.test(hostOf(row.endpoint)) && /^anthropic\//i.test(model)) || /^api\.anthropic\.com$/i.test(hostOf(row.endpoint))) ? { promptCache: true } : {}),
  };
  if (provider === 'google') {
    gateway.fetcher = async (url, init) => {
      const cooling = await AiModelHealth.exists({ profileId: row._id, model: '', rateLimitUntil: { $gt: new Date() } });
      if (cooling) throw new GatewayError('rate_limit', { httpStatus: 429, kind: 'active_rate_cooldown', providerMessage: 'Google rate-limit cooldown is active. No request was sent.' });
      return fetch(url, init);
    };
  }
  validateGatewayConfiguration(gateway);
  // Free models take tools the way the model checks found works best (native or described in the prompt).
  if (free && mongoose.connection.readyState === 1) {
    const check = await AiModelCheck.findOne({ profileId: row._id, model }).select('toolMode').lean<{ toolMode?: 'native' | 'prompted' | null }>();
    if (check?.toolMode === 'prompted') gateway.toolMode = 'prompted';
  }
  return {
    gateway,
    profile: {
      id: String(row._id),
      label: companyDisplayName({ label: row.label, provider }),
      tier: row.tier,
      model,
      provider,
    },
  };
}

function hostOf(endpoint: string): string {
  try {
    return new URL(endpoint).hostname;
  } catch {
    return '';
  }
}
