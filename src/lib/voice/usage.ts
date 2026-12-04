import 'server-only';
import { withCacheTally, type ModelCallReceipt } from '@nucleas/ai-core/gateway';
import { Types } from 'mongoose';
import { AiBudget, AiRun } from '@/lib/models/AiControl';
import { assistantLedgerProjectId } from '@/lib/ai/company/assistantLedger';
import { getPipelineInferencePolicy } from '@/lib/ai/control/config';
import { reserveRunBudget, settleRunBudget, BudgetAdmissionError } from '@/lib/ai/control/budgets';
import { aiTransaction } from '@/lib/ai/control/transaction';
import { readItemCapMicros } from '@/lib/ai/control/itemCap';

// Whisper is billed per minute, rounded to the nearest second. Snapshot the rate on each run.
export const WHISPER_RATE_MICROS_PER_MINUTE = 6000;
export function voiceCharge(seconds: number | null) {
  if (seconds === null || !Number.isFinite(seconds) || seconds <= 0) return null;
  const billedSeconds = Math.max(1, Math.round(seconds));
  return { billedSeconds, costMicros: billedSeconds * WHISPER_RATE_MICROS_PER_MINUTE / 60 };
}

/** Persist an attempt before spending. No audio or transcript is retained in the ledger. */
export async function trackVoiceTranscription(organizationId: string, userId: string,
  transcribe: () => Promise<{text: string; durationSeconds: number | null}>) {
  const projectId = assistantLedgerProjectId(organizationId);
  // The recorder stops at 30 seconds. This is an estimate; settlement uses provider duration.
  const reservationMicros = 3000;
  if (await readItemCapMicros(organizationId) < reservationMicros) throw new BudgetAdmissionError('The work budget is too small for a voice command.');
  const runId = await aiTransaction(async session => {
    const policy = await getPipelineInferencePolicy(organizationId, String(projectId), session, {requirePositiveReservation: false});
    const [run] = await AiRun.create([{organizationId, projectId, createdByUserId: new Types.ObjectId(userId),
      role: 'worker', status: 'queued', model: 'whisper-1', provider: 'openai', usageCategory: 'voice_transcription',
      credentialLabel: 'OpenAI · server transcription credential',
      inputDigest: 'voice-audio-not-retained', policyDigest: policy.digest, rateMicrosPerMinute: WHISPER_RATE_MICROS_PER_MINUTE,
    }], {session});
    const budgetIds: Types.ObjectId[] = [];
    for (const [scopeKey, limitMicros] of [['organization', policy.organizationLimitMicros], [`project:${projectId}`, policy.projectLimitMicros]] as const) {
      const budget = await AiBudget.findOneAndUpdate({organizationId, scopeKey, period: new Date().toISOString().slice(0,7)},
        {$set: {limitMicros}, $setOnInsert: {spentMicros: 0, reservedMicros: 0}}, {session, upsert: true, new: true});
      budgetIds.push(budget._id);
    }
    await reserveRunBudget(organizationId, run._id, budgetIds, reservationMicros, session);
    await AiRun.updateOne({_id: run._id, organizationId}, {$set: {status: 'running', startedAt: new Date()}}, {session});
    return run._id;
  });
  let result: {text: string; durationSeconds: number | null};
  let modelCalls: ModelCallReceipt[] = [];
  try { result = await withCacheTally(async tally => { try { return await transcribe(); } finally { modelCalls = tally.calls ?? []; } }); }
  catch (error) {
    // A timeout or rejected response does not prove that the provider charged nothing.
    await AiRun.updateOne({_id: runId, organizationId}, {$set: {status: 'failed', completedAt: new Date(), modelCalls, failureCode: 'voice_transcription_unconfirmed'}});
    throw error;
  }
  const charge = voiceCharge(result.durationSeconds);
  await aiTransaction(async session => {
    await settleRunBudget(organizationId, runId, charge?.costMicros ?? null, session);
    await AiRun.updateOne({_id: runId, organizationId}, {$set: {status: 'completed', completedAt: new Date(),
      modelCalls,
      ...(charge ? {audioSeconds: result.durationSeconds, billedAudioSeconds: charge.billedSeconds, costMicros: charge.costMicros} : {}),
    }}, {session});
  });
  return result.text;
}

export async function voiceUsage(organizationId: string, period: string, projectId?: string) {
  const start = new Date(`${period}-01T00:00:00Z`), end = new Date(start);
  end.setUTCMonth(end.getUTCMonth()+1);
  const [row] = await AiRun.aggregate<{attempts:number; completed:number; audioSeconds:number; costMicros:number; unknownCosts:number}>([
    {$match: {organizationId, usageCategory: 'voice_transcription', createdAt: {$gte: start, $lt: end}, ...(projectId ? {projectId: new Types.ObjectId(projectId)} : {})}},
    {$group: {_id: null, attempts: {$sum: 1}, completed: {$sum: {$cond: [{$eq: ['$status','completed']},1,0]}},
      audioSeconds: {$sum: '$audioSeconds'}, costMicros: {$sum: '$costMicros'},
      unknownCosts: {$sum: {$cond: [{$eq: [{$ifNull: ['$costMicros',null]},null]},1,0]}},
    }}, {$project: {_id:0}},
  ]);
  return row ?? {attempts:0, completed:0, audioSeconds:0, costMicros:0, unknownCosts:0};
}
