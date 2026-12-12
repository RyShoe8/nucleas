import 'server-only';
import { Types } from 'mongoose';
import { AiBudget, AiBudgetReservation, AiPlanningJob, AiDispatchLock, AiRun, AiRunEvent } from '@/lib/models/AiControl';
import { aiTransaction } from './transaction';
import { releaseRunBudgetWithoutCost, settleRunBudget } from './budgets';
import { AiHttpError } from './access';

/** Runs in these states never execute again (chat and planning only start runs from queued; blocked is final). */
export const FINISHED_RUN_STATUSES = ['completed', 'blocked', 'failed', 'cancelled'];

export function reservationCost(run: { status: string; costMicros?: number | null }) {
  if (!FINISHED_RUN_STATUSES.includes(run.status)) return null;
  return Number.isSafeInteger(run.costMicros) && run.costMicros! >= 0 ? run.costMicros! : null;
}

export async function listReservations(organizationId: string) {
  const period = new Date().toISOString().slice(0, 7);
  const budget = await AiBudget.findOne({ organizationId, scopeKey: 'organization', period }).lean();
  if (!budget) return { period, rows: [], total: 0 };
  const filter = { organizationId, budgetId: budget._id, state: 'reserved' };
  const [holds, total] = await Promise.all([
    AiBudgetReservation.find(filter).sort({ createdAt: 1 }).limit(200).lean(),
    AiBudgetReservation.countDocuments(filter),
  ]);
  const runs = await AiRun.find({ organizationId, _id: { $in: holds.map(h => h.runId) } })
    .select('status model provider costMicros createdAt completedAt modelCalls workId workRunId failureCode').lean();
  return { period, total, rows: holds.map(hold => {
    const run = runs.find(r => String(r._id) === String(hold.runId));
    return { runId: String(hold.runId), reservedMicros: hold.amountMicros,
      createdAt: hold.createdAt, status: run?.status ?? 'unavailable', model: run?.model ?? 'Unknown model',
      provider: run?.provider ?? 'Unavailable', costMicros: run ? reservationCost(run) : null,
      workId: run?.workId?.toString(), workRunId: run?.workRunId?.toString(), failure: run?.failureCode,
      terminal: !!run && FINISHED_RUN_STATUSES.includes(run.status),
      receipts: (run?.modelCalls ?? []).map(c => ({ host: c.endpointHost, status: c.httpStatus, state: c.state, requestId: c.requestId })),
    };
  }) };
}

export async function reconcileReservation(organizationId: string, actor: string, runId: string,
  verified?: { actualMicros: number; evidence: string }) {
  return aiTransaction(async session => {
    const run = await AiRun.findOne({ _id: new Types.ObjectId(runId), organizationId }).session(session);
    if (!run) throw new AiHttpError(404, 'Run unavailable.');
    if (!FINISHED_RUN_STATUSES.includes(run.status)) throw new AiHttpError(409, 'This run can still execute. Its reservation cannot be reconciled yet.');
    const holds = await AiBudgetReservation.find({ organizationId, runId: run._id }).session(session);
    if (!holds.length) throw new AiHttpError(404, 'Reservation unavailable.');
    if (holds.every(h => h.state === 'settled')) return { alreadySettled: true };
    const recorded = reservationCost(run);
    if (verified && (!Number.isSafeInteger(verified.actualMicros) || verified.actualMicros < 0 || verified.evidence.trim().length < 10))
      throw new AiHttpError(400, 'Enter the verified cost and supporting evidence.');
    // Manual entry is only for unknown costs; it cannot overwrite existing accounting.
    const actual = recorded ?? verified?.actualMicros;
    if (actual === undefined || actual === null) throw new AiHttpError(409, 'Cost is unknown. Verify provider usage before reconciling.');
    await settleRunBudget(organizationId, run._id, actual, session);
    run.costMicros = actual;
    run.revision += 1;
    await run.save({ session });
    await AiRunEvent.create([{ organizationId, projectId: run.projectId, runId: run._id,
      sequence: run.revision, type: 'budget.reconciled',
      summary: `Administrator ${actor} reconciled reservation at ${actual} micros. ${recorded !== null ? 'Used recorded run cost.' : `Verified cost: ${verified!.evidence.trim()}`}`,
    }], { session });
    return { actualMicros: actual, alreadySettled: false };
  });
}

/** Background settlement requires a final run with an actual recorded amount. Age alone is insufficient. */
export async function reconcileRecordedHolds(limit = 30) {
  const eligible = await AiBudgetReservation.aggregate<{ organizationId: string; runId: Types.ObjectId }>([
    { $match: { state: { $in: ['reserved', 'released'] } } },
    { $group: { _id: { organizationId: '$organizationId', runId: '$runId' } } },
    { $lookup: { from: AiRun.collection.name, localField: '_id.runId', foreignField: '_id', as: 'run' } },
    { $unwind: '$run' },
    { $match: { 'run.status': { $in: FINISHED_RUN_STATUSES }, 'run.costMicros': { $type: 'number', $gte: 0 },
      $expr: { $eq: ['$run.organizationId', '$_id.organizationId'] } } },
    { $limit: limit },
    { $project: { _id: 0, runId: '$_id.runId', organizationId: '$_id.organizationId' } },
  ]);
  let settled = 0;
  for (const row of eligible) {
    const result = await reconcileReservation(row.organizationId, 'scheduled reconciliation', String(row.runId));
    if (!result.alreadySettled) settled++;
  }
  return settled;
}

export const STALE_HOLD_DEFAULT_HOURS = 24;
export const STALE_HOLD_MAX_HOURS = 24 * 90;
const STALE_BATCH_LIMIT = 500;
type StaleRun = { status: string; costMicros?: number | null; modelCalls?: unknown[] | null } | null | undefined;
export type StaleBlocker = 'missing' | 'active' | 'recent' | 'receipts' | 'recorded_cost';

/** Why a hold cannot be released without a cost, or null when it can. */
export function staleHoldBlocker(run: StaleRun, holdCreatedAt: Date, cutoff: Date): StaleBlocker | null {
  if (!run) return 'missing';
  if (!FINISHED_RUN_STATUSES.includes(run.status)) return 'active';
  if (!(holdCreatedAt.getTime() <= cutoff.getTime())) return 'recent';
  if (run.modelCalls?.length) return 'receipts';
  // A run with a recorded cost should be reconciled at that cost, not released.
  if (Number.isSafeInteger(run.costMicros) && run.costMicros! >= 0) return 'recorded_cost';
  return null;
}

function staleCutoff(olderThanHours: number, now: Date) {
  if (!Number.isInteger(olderThanHours) || olderThanHours < 1 || olderThanHours > STALE_HOLD_MAX_HOURS) throw new AiHttpError(400, `Choose an age between 1 and ${STALE_HOLD_MAX_HOURS} hours.`);
  return new Date(now.getTime() - olderThanHours * 3_600_000);
}

async function organizationBudget(organizationId: string) {
  const period = new Date().toISOString().slice(0, 7);
  return AiBudget.findOne({ organizationId, scopeKey: 'organization', period }).lean();
}

export async function previewStaleHolds(organizationId: string, olderThanHours = STALE_HOLD_DEFAULT_HOURS, now = new Date()) {
  const cutoff = staleCutoff(olderThanHours, now);
  const skipped: Record<StaleBlocker, number> = { missing: 0, active: 0, recent: 0, receipts: 0, recorded_cost: 0 };
  const result = { olderThanHours, cutoff: cutoff.toISOString(), count: 0, totalMicros: 0, runIds: [] as string[], skipped, more: false };
  const budget = await organizationBudget(organizationId);
  if (!budget) return result;
  const holds = await AiBudgetReservation.find({ organizationId, budgetId: budget._id, state: 'reserved' }).sort({ createdAt: 1 }).lean();
  const runs = await AiRun.find({ organizationId, _id: { $in: holds.map(h => h.runId) } }).select('status costMicros modelCalls').lean();
  for (const hold of holds) {
    const blocker = staleHoldBlocker(runs.find(r => String(r._id) === String(hold.runId)), hold.createdAt, cutoff);
    if (blocker) { skipped[blocker] += 1; continue; }
    if (result.runIds.length >= STALE_BATCH_LIMIT) { result.more = true; continue; }
    result.runIds.push(String(hold.runId)); result.totalMicros += hold.amountMicros;
  }
  result.count = result.runIds.length;
  return result;
}

/** Releases only the previewed holds that are still eligible when re-checked inside each transaction. */
export async function releaseStaleHolds(organizationId: string, actor: string, olderThanHours: number, runIds: string[], now = new Date()) {
  const cutoff = staleCutoff(olderThanHours, now);
  const ids = [...new Set(runIds)];
  if (!ids.length || ids.length > STALE_BATCH_LIMIT || ids.some(id => !Types.ObjectId.isValid(id))) throw new AiHttpError(400, 'Review the stale holds again before releasing them.');
  const budget = await organizationBudget(organizationId);
  if (!budget) throw new AiHttpError(409, 'No budget is active this month.');
  let released = 0, releasedMicros = 0, skipped = 0;
  for (const id of ids) {
    const outcome = await aiTransaction(async session => {
      const run = await AiRun.findOne({ _id: new Types.ObjectId(id), organizationId }).session(session);
      const hold = await AiBudgetReservation.findOne({ organizationId, runId: new Types.ObjectId(id), budgetId: budget._id, state: 'reserved' }).session(session);
      if (!run || !hold || staleHoldBlocker(run, hold.createdAt, cutoff)) return null;
      const amount = hold.amountMicros;
      const { count } = await releaseRunBudgetWithoutCost(organizationId, run._id, session);
      if (!count) return null;
      run.revision += 1;
      await run.save({ session });
      await AiRunEvent.create([{ organizationId, projectId: run.projectId, runId: run._id, sequence: run.revision, type: 'budget.released',
        summary: `Administrator ${actor} released a stale $${(amount / 1_000_000).toFixed(6)} hold without a confirmed cost. The run was ${run.status}, older than ${olderThanHours} hours, and had no saved transport receipts. The cost remains unknown and was not recorded as spend.`,
      }], { session });
      return amount;
    });
    if (outcome === null) skipped += 1; else { released += 1; releasedMicros += outcome; }
  }
  return { released, releasedMicros, skipped };
}

/** Release capacity while retaining receipts and allowing a later verified charge to settle both scopes. */
export async function expireUnknownHold(organizationId: string, runId: Types.ObjectId, cutoff: Date,
  options?: { reviewedAt: Date; legacyInterrupted?: boolean }) {
  return aiTransaction(async session => {
    const run = await AiRun.findOne({ _id: runId, organizationId, costMicros: null }).session(session);
    if (!run) return false;
    const interrupted = run.status === 'running';
    if (interrupted) {
      const lastSeen = run.reservationHeartbeatAt ?? (options?.legacyInterrupted ? run.updatedAt : undefined);
      if (!run.modelProfileId || !lastSeen || lastSeen > cutoff) return false;
      if (await AiPlanningJob.exists({ organizationId, runId, active: true }).session(session)) return false;
      if (await AiDispatchLock.exists({ runId, expiresAt: { $gt: new Date() } }).session(session)) return false;
    } else if (!FINISHED_RUN_STATUSES.includes(run.status) || run.updatedAt > (options?.reviewedAt ?? cutoff)) return false;

    const release = await releaseRunBudgetWithoutCost(organizationId, runId, session);
    if (!release.count) return false;
    if (interrupted) {
      run.status = 'blocked';
      run.failureCode = 'interrupted';
      run.completedAt = new Date();
    }
    run.revision++;
    await run.save({ session });
    await AiRunEvent.create([{ organizationId, projectId: run.projectId, runId, sequence: run.revision,
      type: 'budget.released', summary: `${options ? 'Operator reconciliation' : 'Scheduled reconciliation'} released a reservation for ${interrupted ? 'an interrupted call' : 'a finished call'}. Provider cost remains unknown. Receipts retained for later settlement.`,
    }], { session });
    return true;
  });
}

export async function expireUnknownHolds(now = new Date(), limit = 30) {
  const cutoff = new Date(now.getTime() - 24 * 3_600_000);
  const rows = await AiBudgetReservation.aggregate<{ organizationId: string; runId: Types.ObjectId }>([
    { $match: { state: 'reserved', createdAt: { $lte: cutoff } } },
    { $group: { _id: { organizationId: '$organizationId', runId: '$runId' } } },
    { $lookup: { from: AiRun.collection.name, localField: '_id.runId', foreignField: '_id', as: 'run' } },
    { $unwind: '$run' },
    { $match: { 'run.costMicros': null, $expr: { $eq: ['$run.organizationId', '$_id.organizationId'] }, $or: [
      { 'run.status': { $in: FINISHED_RUN_STATUSES }, 'run.updatedAt': { $lte: cutoff } },
      { 'run.status': 'running', 'run.modelProfileId': { $type: 'objectId' }, 'run.reservationHeartbeatAt': { $lte: cutoff } },
    ] } },
    { $sort: { 'run.updatedAt': 1 } }, { $limit: limit },
    { $project: { _id: 0, runId: '$_id.runId', organizationId: '$_id.organizationId' } },
  ]);
  let released = 0;
  for (const row of rows) {
    if (await expireUnknownHold(row.organizationId, row.runId, cutoff)) released++;
  }
  return released;
}
