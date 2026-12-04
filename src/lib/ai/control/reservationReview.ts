import 'server-only';
import { Types } from 'mongoose';
import { AiBudget, AiBudgetReservation, AiRun, AiRunEvent } from '@/lib/models/AiControl';
import { aiTransaction } from './transaction';
import { settleRunBudget } from './budgets';
import { AiHttpError } from './access';

export function reservationCost(run: { status: string; costMicros?: number | null }) {
  if (!['completed', 'failed', 'cancelled'].includes(run.status)) return null;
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
    .select('status model provider costMicros createdAt completedAt modelCalls').lean();
  return { period, total, rows: holds.map(hold => {
    const run = runs.find(r => String(r._id) === String(hold.runId));
    return { runId: String(hold.runId), reservedMicros: hold.amountMicros,
      createdAt: hold.createdAt, status: run?.status ?? 'unavailable', model: run?.model ?? 'Unknown model',
      provider: run?.provider ?? 'Unavailable', costMicros: run ? reservationCost(run) : null,
      terminal: !!run && ['completed', 'failed', 'cancelled'].includes(run.status),
      receipts: (run?.modelCalls ?? []).map(c => ({ host: c.endpointHost, status: c.httpStatus, state: c.state, requestId: c.requestId })),
    };
  }) };
}

export async function reconcileReservation(organizationId: string, actor: string, runId: string,
  verified?: { actualMicros: number; evidence: string }) {
  return aiTransaction(async session => {
    const run = await AiRun.findOne({ _id: new Types.ObjectId(runId), organizationId }).session(session);
    if (!run) throw new AiHttpError(404, 'Run unavailable.');
    if (!['completed', 'failed', 'cancelled'].includes(run.status)) throw new AiHttpError(409, 'This run can still execute. Its reservation cannot be reconciled yet.');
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
