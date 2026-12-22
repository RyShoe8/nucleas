import { Types } from 'mongoose';
import { AiBudgetReservation, AiRun, AiRunEvent } from '@/lib/models/AiControl';
import { aiTransaction } from './control/transaction';
import { settleRunBudget } from './control/budgets';

/** An administrator supplies a confirmed cost and evidence; both budget scopes and the run update atomically. */
export async function reconcileHold(organizationId: string, runId: string, userId: string, actualMicros: number, reason: string) {
  if (!Types.ObjectId.isValid(runId) || !Number.isSafeInteger(actualMicros) || actualMicros < 0 || reason.trim().length < 10 || reason.length > 500) throw new Error('Enter a valid run, confirmed cost and an explanation of at least 10 characters.');
  return aiTransaction(async (session) => {
    const run = await AiRun.findOne({ _id: new Types.ObjectId(runId), organizationId }).session(session);
    if (!run || !['completed', 'blocked', 'failed', 'cancelled'].includes(run.status)) throw new Error('Only finished runs can be reconciled. Active or missing runs cannot be released.');
    if (!(await AiBudgetReservation.exists({ organizationId, runId: run._id, state: 'reserved' }).session(session))) throw new Error('This hold has already been reconciled. Refresh the list.');
    await settleRunBudget(organizationId, run._id, actualMicros, session);
    run.costMicros = actualMicros;
    run.revision += 1;
    await run.save({ session });
    await AiRunEvent.create([{ organizationId, projectId: run.projectId, runId: run._id, sequence: run.revision, type: 'budget.reconciled', summary: `Administrator ${userId} confirmed cost $${(actualMicros / 1_000_000).toFixed(6)}. Evidence: ${reason.trim()}` }], { session });
  });
}
