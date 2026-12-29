import 'server-only';
import {operatorOutcomes} from '../operator/outcomes';
import { CapabilityGaps, listingMetrics } from '../operator/metrics';
import { Types } from 'mongoose';
import { AiRun } from '@/lib/models/AiControl';
import { Job, JobRun } from '@/lib/models/Job';
import { PublishDelivery } from '@/lib/models/Publishing';
import { LocalListingAttempt } from '@/lib/models/LocalListingAttempt';
import { LinkOpportunity } from '@/lib/models/LinkOpportunity';
import { linkGoalCredit, linkGoalKey } from './goalProgress';

import {blockerGroup,compareRuns,runBenchmark,repeatedFailures} from './runBenchmark';
export {blockerGroup} from './runBenchmark';

export async function workReliability(organizationId: Types.ObjectId, now = new Date(), rollout?: Date) {
  const since = new Date(now.getTime() - 30 * 86400000);
  const windowMs = rollout ? Math.min(14 * 86400000, now.getTime() - rollout.getTime()) : 0;
  const before = rollout ? new Date(rollout.getTime() - windowMs) : null;
  const after = rollout ? new Date(rollout.getTime() + windowMs) : null;
  const period = () => ({
    attempts: 0, failed: 0, researchProgress: 0, awaitingReview: 0, completed: 0,
    accepted: 0, rejected: 0, running: 0, creditedLinks: 0, posted: 0, costMicros: 0, unknownCosts: 0,
  });
  const comparisons = new Map<string, { before: ReturnType<typeof period>; after: ReturnType<typeof period> }>();
  function cohort(jobId: string, at: Date) {
    if (!rollout || !before || !after || at < before || at >= after) return;
    const pair = comparisons.get(jobId) ?? { before: period(), after: period() };
    comparisons.set(jobId, pair);
    return at < rollout ? pair.before : pair.after;
  }
  const [jobs, runs, opportunities, deliveries, queueSamples, operatorRoutes, localVisits] = await Promise.all([
    Job.find({ organizationId }).select('companyId design.title design.skill createdAt events.action events.at events.note').lean(),
    JobRun.find({ organizationId, startedAt: { $gte: since, $lte: now } })
      .select('jobId status startedAt finishedAt error blocker dryRun outcomeKind costMicros costUnknown researchProgress.recalled researchProgress.verified modelPath.stage modelPath.free modelPath.blocker modelPath.budgetScope modelPath.dispatch deferredReview.reason review.verdict decidedByUserId').lean(),
    LinkOpportunity.find({ organizationId })
      .select(['jobId opportunityUrl values.opportunity_type values.type history.at history.status history.userId history.verification submittedAt',
        ...['submission','history.submission'].flatMap(prefix=>['attemptId','startedAt','finishedAt','executor','state','receipt.modelPath.blocker','receipt.confirmation','receipt.status','receipt.message','receipt.progress','receipt.handoff.revision','receipt.costMicros','receipt.modelPath.free','receipt.modelPath.costMicros','receipt.operator'].map(key=>prefix+'.'+key))].join(' ')).lean(),
    PublishDelivery.aggregate<{ _id: Types.ObjectId; posted: number; uncertain: number; postedBefore: number; postedAfter: number }>([
      { $match: { organizationId, $or: [{ postedAt: { $gte: since, $lte: now }, status: 'posted' }, { status: 'uncertain' }] } },
      { $group: { _id: '$jobId', posted: { $sum: { $cond: [{ $eq: ['$status', 'posted'] }, 1, 0] } },
        uncertain: { $sum: { $cond: [{ $eq: ['$status', 'uncertain'] }, 1, 0] } },
        postedBefore: { $sum: { $cond: [rollout && before ? { $and: [{ $eq: ['$status', 'posted'] }, { $gte: ['$postedAt', before] }, { $lt: ['$postedAt', rollout] }] } : false, 1, 0] } },
        postedAfter: { $sum: { $cond: [rollout && after ? { $and: [{ $eq: ['$status', 'posted'] }, { $gte: ['$postedAt', rollout] }, { $lt: ['$postedAt', after] }] } : false, 1, 0] } },
      } },
    ]),
    AiRun.aggregate<{ _id: Types.ObjectId; calls: number; meanMs: number }>([
      { $match: { organizationId, startedAt: { $gte: since, $lte: now }, workId: { $type: 'objectId' }, dispatchWaitMs: { $type: 'number' } } },
      { $group: { _id: '$workId', calls: { $sum: 1 }, meanMs: { $avg: '$dispatchWaitMs' } } },
    ]),
    operatorOutcomes(organizationId,since,now),
    LocalListingAttempt.find({organizationId,startedAt:{$gte:since,$lte:now}})
      .select('opportunityId startedAt assisted').lean(),
  ]);
  const stats = new Map<string, { jobId: string; companyId: string; title: string; runs: number; completed: number; failed: number; planningFailures: number; trialRuns: number; unknownCosts: number; failedCostMicros: number; diagnostics:Record<string,number>;refusals:number;deferred:number;blockers: Record<string, number>; researchPasses: number; posted: number; uncertain: number; creditedDestinations: number; recalledLeads: number; confirmedFacts: number; humanDecisions: number }>();
  let created = 0;
  for (const job of jobs) {
    if (job.createdAt >= since && job.createdAt <= now) created++;
    const blockers: Record<string, number> = {};
    const failures = job.events.filter(e => e.action === 'design_failed' && e.at >= since && e.at <= now);
    for (const e of failures) {
      const reason = blockerGroup(e.note ?? '');
      blockers[reason] = (blockers[reason] ?? 0) + 1;
    }
    stats.set(String(job._id), { jobId: String(job._id), companyId: String(job.companyId), title: job.design?.title ?? 'Work planning', runs: 0, completed: 0, failed: 0, planningFailures: failures.length, trialRuns: 0, unknownCosts: 0, failedCostMicros: 0, diagnostics:{},refusals:0,deferred:0,blockers, researchPasses: 0, posted: 0, uncertain: 0, creditedDestinations: 0, recalledLeads: 0, confirmedFacts: 0, humanDecisions: 0 });
  }
  for (const delivery of deliveries) {
    const row = stats.get(String(delivery._id));
    if (row) { row.posted = delivery.posted; row.uncertain = delivery.uncertain; }
    if (row && (delivery.postedBefore || delivery.postedAfter)) {
      const pair = { before: period(), after: period() };
      pair.before.posted = delivery.postedBefore;
      pair.after.posted = delivery.postedAfter;
      comparisons.set(row.jobId, pair);
    }
  }
  type RouteTotals = { route: string; attempts: number; passedReview: number; awaitingReview: number; rejected: number; progress: number; failed: number; costMicros: number; unknownCosts: number };
  const routesByJob = new Map<string, Map<string, RouteTotals>>();
  let unattributedRuns = 0;
  for (const run of runs) {
    const row = stats.get(String(run.jobId));
    if (!row) { unattributedRuns++; continue; }
    row.runs++;
    if (!run.dryRun) {
      if(run.status==='running' && run.deferredReview?.reason)row.deferred++;
      if(Array.isArray(run.modelPath)){
        const failedStep=run.modelPath.find(step=>step?.blocker);
        const first=failedStep?.budgetScope??failedStep?.blocker;
        if(first)row.diagnostics[first]=(row.diagnostics[first]??0)+1;
        row.refusals+=run.modelPath.filter(step=>step?.dispatch==='refused').length;
      }
      row.recalledLeads += run.researchProgress?.recalled ?? 0;
      row.confirmedFacts += run.researchProgress?.verified ?? 0;
      if (run.decidedByUserId) row.humanDecisions++;
    }
    const sample = !run.dryRun && cohort(row.jobId, run.startedAt);
    if (sample) {
      sample.attempts++;
      sample.costMicros += run.costMicros ?? 0;
      if (run.costUnknown || run.costMicros == null) sample.unknownCosts++;
      if (run.status === 'failed') sample.failed++;
      else if (run.status === 'running') sample.running++;
      else if (run.status === 'rejected') sample.rejected++;
      else if (run.status === 'needs_review') sample.awaitingReview++;
      else if (run.status === 'completed') {
        if (run.outcomeKind === 'research_progress') sample.researchProgress++;
        else {
          sample.completed++;
          if (run.decidedByUserId) sample.accepted++;
        }
      }
    }
    if (!run.dryRun && run.status !== 'running' && Array.isArray(run.modelPath)) {
      const steps = run.modelPath.flatMap(step => step && typeof step.stage === 'string' && typeof step.free === 'boolean'
        ? [`${step.stage} (${step.free ? 'free' : 'paid'})`] : []);
      if (steps.length) {
        const route = steps.filter((step, i) => step !== steps[i - 1]).join(' → ');
        const routes = routesByJob.get(row.jobId) ?? new Map<string, RouteTotals>();
        const totals = routes.get(route) ?? { route, attempts: 0, passedReview: 0, awaitingReview: 0, rejected: 0, progress: 0, failed: 0, costMicros: 0, unknownCosts: 0 };
        totals.attempts++;
        if (run.status === 'failed') totals.failed++;
        else if (run.status === 'rejected') totals.rejected++;
        else if (run.status === 'needs_review') totals.awaitingReview++;
        else if (run.outcomeKind === 'research_progress') totals.progress++;
        else if (run.review?.verdict === 'pass') totals.passedReview++;
        totals.costMicros += run.costMicros ?? 0;
        if (run.costUnknown || run.costMicros == null) totals.unknownCosts++;
        routes.set(route, totals);
        routesByJob.set(row.jobId, routes);
      }
    }
    if (!run.dryRun && run.outcomeKind === 'research_progress') row.researchPasses++;
    if (run.dryRun) row.trialRuns++;
    if (run.status === 'completed') row.completed++;
    if (run.status !== 'failed') continue;
    row.failed++;
    row.failedCostMicros += run.costMicros ?? 0;
    if (run.costUnknown || run.costMicros == null) row.unknownCosts++;
    const reason = run.blocker ?? blockerGroup(run.error ?? '');
    row.blockers[reason] = (row.blockers[reason] ?? 0) + 1;
  }
  const firstCredits = new Map<string, { jobId: string; date: Date }>();
  for (const op of opportunities) {
    const date = linkGoalCredit(op);
    if (!date) continue;
    const jobId = String(op.jobId);
    const key = jobId + '|' + linkGoalKey(op);
    const previous = firstCredits.get(key);
    if (!previous || date < previous.date) firstCredits.set(key, { jobId, date });
  }
  for (const { jobId, date } of firstCredits.values()) {
    const row = stats.get(jobId);
    const sample = cohort(jobId, date);
    if (sample) sample.creditedLinks++;
    if (row && date >= since && date <= now) row.creditedDestinations++;
  }
  const queueByJob = new Map(queueSamples.map(sample => [String(sample._id), sample]));
  const gaps = new CapabilityGaps();
  const browser = listingMetrics(opportunities,before??since,after??now,rollout,gaps,localVisits);
  const rows = [...stats.values()].filter(r => r.runs || r.planningFailures || r.creditedDestinations || r.posted || r.uncertain || browser.has(r.jobId))
    .sort((a,b) => b.failed + b.planningFailures - a.failed - a.planningFailures)
    .map(row => ({ ...row, browser:browser.get(row.jobId), queue: queueByJob.get(row.jobId), comparison: comparisons.get(row.jobId), routes: [...(routesByJob.get(row.jobId)?.values() ?? [])].sort((a,b) => b.attempts - a.attempts) }));
  const skills=new Map(jobs.map(job=>[String(job._id),job.design?.skill??'unclassified']));
  const groups=new Map<string,typeof runs>();
  for(const run of runs){
    if(run.dryRun)continue;
    const skill=skills.get(String(run.jobId))??'unclassified';
    const group=groups.get(skill)??[];
    group.push(run);
    groups.set(skill,group);
  }
  const benchmarks=[...groups].map(([skill,group])=>({
    skill,live:runBenchmark(group),repeated:repeatedFailures(group,rollout,before??undefined,after??undefined),comparison:before&&rollout&&after?compareRuns(group,before,rollout,after):null
  })).sort((a,b)=>b.live.failed-a.live.failed||b.live.attempts-a.live.attempts);
  return { proposals: gaps.proposals(), benchmarks,operatorRoutes, comparisonWindow: before && rollout && after ? { start: before.toISOString(), boundary: rollout.toISOString(), end: after.toISOString() } : null, since: since.toISOString(), until: now.toISOString(), created, unattributedRuns, rows };
}
