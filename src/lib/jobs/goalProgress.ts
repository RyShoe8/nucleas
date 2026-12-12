import 'server-only';
import { JobRun } from '@/lib/models/Job';
import { LinkOpportunity } from '@/lib/models/LinkOpportunity';
import { Types } from 'mongoose';
import { goalPeriod, insideWorkWindow } from './schedule';
import type { JobDesign } from './schema';

/** Each destination is credited once, on its first evidenced outcome, never again on verification. */
export function linkGoalCredit(row: { values?: Record<string, unknown>; history?: { at: Date; status: string; verification?: string | null; userId?: unknown; submission?: { receipt?: { confirmation?: string } } | null }[]; submission?: { receipt?: { confirmation?: string }; finishedAt?: Date | null } | null; submittedAt?: Date | null }) {
    const directory = /directory|listing/i.test(String(row.values?.opportunity_type ?? row.values?.type ?? ''));
    const dates = (row.history ?? []).flatMap(h => h.verification === 'found' || directory && h.status === 'submitted' && (h.userId || h.submission?.receipt?.confirmation) ? [new Date(h.at)] : []);
    if (directory && row.submission?.receipt?.confirmation && row.submittedAt) dates.push(new Date(row.submittedAt));
    return dates.filter(d => Number.isFinite(d.getTime())).sort((a,b)=>a.getTime()-b.getTime())[0] ?? null;
}
export function linkGoalKey(row: { opportunityUrl: string; values?: Record<string, unknown> }) {
    try {
        const url = new URL(row.opportunityUrl);
        return /directory|listing/i.test(String(row.values?.opportunity_type ?? row.values?.type ?? ''))
            ? url.hostname.replace(/^www\./, '') : url.origin + url.pathname.replace(/\/$/, '');
    } catch { return row.opportunityUrl; }
}
export async function readGoalProgress(jobId: Types.ObjectId, design: JobDesign, now = new Date()) {
    const period = goalPeriod(design.schedule, now);
    let completed = 0, pending = 0;
    if (design.skill === 'link_building') {
        const rows = await LinkOpportunity.find({ jobId }).select('runId values history submission submittedAt opportunityUrl dismissedAt status').lean();
        const credited = new Map<string,Date>(), pendingKeys = new Set<string>();
        for (const row of rows) {
            const key = linkGoalKey(row);
            const date = linkGoalCredit(row);
            if (date && (!credited.has(key) || date < credited.get(key)!)) credited.set(key,date);
            if (!row.dismissedAt && ['recommended','approved','saved','submitted'].includes(row.status)) pendingKeys.add(key);
        }
        completed = [...credited.values()].filter(d=>d>=period.start&&d<period.end).length;
        pending = [...pendingKeys].filter(key=>!credited.has(key)).length;
        const awaiting = await JobRun.find({jobId, dryRun:false, status:{$in:['running','needs_review']}, _id:{$nin:rows.map(row=>row.runId)}}).select('output').lean();
        pending += awaiting.reduce((sum,run)=>sum+Math.max(1,run.output?.records?.length??0),0);
    } else {
        const runs = await JobRun.find({ jobId, dryRun: false, status: { $in: ['completed','needs_review','running'] }, startedAt: { $gte: period.start, $lt: period.end } }).select('status output').lean();
        for (const run of runs) { const n = run.output?.records?.length ?? 0; if(run.status==='completed') completed+=n; else pending+=Math.max(1,n); }
    }
    const target = design.schedule.goal?.quantity ?? 0;
    return { completed, pending, target, due: period.due, periodStart: period.start.toISOString(), periodEnd: period.end.toISOString(), canStart: insideWorkWindow(design.schedule,now) && completed+pending < period.due && completed+pending < target };
}
