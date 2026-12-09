import { Types, type PipelineStage } from 'mongoose';
import { CompanyAssistantTurn } from '@/lib/models/CompanyAssistantTurn';
import { CompanyPlan } from '@/lib/models/CompanyPlan';
import { BuildRequest } from '@/lib/models/BuildRequest';
import { Job, JobRun } from '@/lib/models/Job';

export interface EventCostMetric {
  kind: 'question' | 'plan' | 'job';
  events: number;
  successful: number | null;
  costMicros: number;
  unknownCostEvents: number;
  averageCostMicros: number | null;
  costPerSuccessMicros: number | null;
}
type Counts = { _id?: string; events: number; successful: number; costMicros: number; unknownCostEvents: number };
const unknown = (field: string) => ({ $not: [{ $isNumber: field }] });
const group = (id: unknown, cost: string, success: unknown, costUnknown: unknown = unknown(cost)) => ({
  $group: { _id: id, events: { $sum: 1 }, successful: { $sum: { $cond: [success, 1, 0] } },
    costMicros: { $sum: { $ifNull: [cost, 0] } }, unknownCostEvents: { $sum: { $cond: [costUnknown, 1, 0] } } },
});

/** Event records already include their model calls: never add the AiRun ledger again.
 * Cohort = events begun in the selected UTC month; their recorded cost/outcome can evolve later.
 * Failed attempts contribute to cost per success. Pending human review does not count as success.
 */
export async function eventCosts(organizationId: string, start: Date, end: Date): Promise<EventCostMetric[]> {
  const empty = { events: 0, successful: 0, costMicros: 0, unknownCostEvents: 0 };
  if (!Types.ObjectId.isValid(organizationId)) return ['question', 'plan', 'job'].map(kind => ({ ...empty, kind: kind as EventCostMetric['kind'], successful: kind === 'question' ? null : 0, averageCostMicros: null, costPerSuccessMicros: null }));
  const org = new Types.ObjectId(organizationId);
  const match = { organizationId: org, createdAt: { $gte: start, $lt: end } };
  const [questions, jobs, builds, meetings] = await Promise.all([
    CompanyAssistantTurn.aggregate<Counts>([
      { $match: { ...match, role: { $in: ['assistant', 'status'] }, meetingCompanyId: { $exists: false } } },
      group(null, '$costMicros', false) as PipelineStage,
    ]),
    JobRun.aggregate<Counts>([
      { $match: { ...match, status: { $in: ['completed', 'failed', 'rejected', 'needs_review'] } } },
      { $lookup: { from: Job.collection.name, localField: 'jobId', foreignField: '_id', as: 'job' } },
      group({ $cond: [{ $eq: [{ $ifNull: ['$researchSkill', { $arrayElemAt: ['$job.design.skill', 0] }] }, 'marketing_plan'] }, 'plan', 'job'] },
        '$costMicros', { $eq: ['$status', 'completed'] }, { $or: [unknown('$costMicros'), { $eq: ['$costUnknown', true] }] }) as PipelineStage,
    ]),
    BuildRequest.aggregate<Counts>([
      { $match: { ...match, status: { $ne: 'planning' } } },
      // A later build failure does not undo a successfully approved planning event.
      group(null, '$planCostMicros', { $or: [{ $ne: [{ $ifNull: ['$approvedAt', null] }, null] }, { $in: ['$status', ['queued', 'building', 'ready', 'pr_opened', 'merged']] }] }) as PipelineStage,
    ]),
    CompanyAssistantTurn.aggregate<Counts>([
      { $match: { organizationId: org, role: { $in: ['assistant', 'status'] }, meetingSessionId: { $type: 'string', $ne: '' }, meetingCompanyId: { $exists: true } } },
      { $group: { _id: { session: '$meetingSessionId', user: '$userId', company: '$meetingCompanyId' }, startedAt: { $min: '$createdAt' },
        costMicros: { $sum: { $ifNull: ['$costMicros', 0] } }, missing: { $sum: { $cond: [unknown('$costMicros'), 1, 0] } } } },
      { $match: { startedAt: { $gte: start, $lt: end } } },
      { $lookup: { from: CompanyPlan.collection.name, let: { session: '$_id.session', user: '$_id.user', company: '$_id.company' }, pipeline: [
        { $match: { organizationId: org, $expr: { $and: [{ $eq: ['$sessionId', '$$session'] }, { $eq: ['$userId', '$$user'] }, { $eq: ['$companyId', '$$company'] }] } } },
        { $limit: 1 }, { $project: { _id: 1 } },
      ], as: 'finalized' } },
      group(null, '$costMicros', { $gt: [{ $size: '$finalized' }, 0] }, { $gt: ['$missing', 0] }) as PipelineStage,
    ]),
  ]);
  return (['question', 'plan', 'job'] as const).map(kind => {
    const groups = kind === 'question' ? questions : kind === 'plan' ? [...builds, ...meetings, ...jobs.filter(g => g._id === 'plan')] : jobs.filter(g => g._id === 'job');
    const counts = groups.reduce((sum, row) => ({ events: sum.events + row.events, successful: sum.successful + row.successful,
      costMicros: sum.costMicros + row.costMicros, unknownCostEvents: sum.unknownCostEvents + row.unknownCostEvents }), { ...empty });
    return { ...counts, kind, successful: kind === 'question' ? null : counts.successful,
      averageCostMicros: counts.events && !counts.unknownCostEvents ? counts.costMicros / counts.events : null,
      costPerSuccessMicros: kind !== 'question' && counts.successful && !counts.unknownCostEvents ? counts.costMicros / counts.successful : null };
  });
}
