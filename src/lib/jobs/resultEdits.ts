import 'server-only';
import { Job, JobRun } from '@/lib/models/Job';
import { aiTransaction } from '@/lib/ai/control/transaction';
import { getJob, type ActionResult } from './jobs';
import { checkRecords, jobDesignSchema, jobRunOutputSchema } from './schema';
import { canEditResult, resultEditSchema, resultRevisionMatch } from '@/lib/work/resultDraft';
import { isCompanyManager, type CompanyViewer } from '@/lib/companies/companyProfile';

export async function editWorkResult(viewer: CompanyViewer, jobId: string, input: unknown): Promise<ActionResult> {
    if (!isCompanyManager(viewer)) return { ok: false, status: 403, error: 'Only managers can edit results.' };
    const parsed = resultEditSchema.safeParse(input);
    if (!parsed.success || JSON.stringify(parsed.data).length > 200000) return { ok: false, status: 400, error: 'The edit is invalid or too large.' };
    const job = await getJob(viewer, jobId, parsed.data.runId);
    if (!job) return { ok: false, status: 404, error: 'Work not found.' };
    if (['archived', 'rejected'].includes(job.status)) return { ok: false, status: 409, error: 'Archived or declined work cannot be edited.' };
    if (!job.canManage) return { ok: false, status: 403, error: 'Only managers can edit results.' };
    const design = jobDesignSchema.safeParse(job.design);
    if (!design.success || !canEditResult(design.data)) return { ok: false, status: 400, error: 'Use this deliverable’s dedicated editor.' };
    const scope = { _id: parsed.data.runId, jobId, organizationId: viewer.organizationId, status: 'needs_review', ...resultRevisionMatch(parsed.data.revision) };
    const run = await JobRun.findOne(scope).lean();
    if (!run) return { ok: false, status: 409, error: 'This result changed or was already reviewed. Refresh before editing.' };
    const output = jobRunOutputSchema.safeParse(run.output);
    if (!output.success || JSON.stringify(output.data).length > 200000) return { ok: false, status: 400, error: 'This result is too large or incomplete for inline editing.' };
    const next = structuredClone(output.data);
    for (const change of parsed.data.changes) {
        const field = design.data.fields.find(f => f.key === change.field);
        if (!field || !next.records[change.record] || ['__proto__', 'constructor', 'prototype'].includes(change.field)) return { ok: false, status: 400, error: 'An edited field is not part of this result.' };
        next.records[change.record].values[change.field] = change.value;
    }
    if (JSON.stringify(next).length > 200000) return { ok: false, status: 400, error: 'The edited result is too large.' };
    const issues = checkRecords(design.data.fields, next);
    if (issues.some(i => i.field && parsed.data.changes.some(c => c.record === i.record && c.field === i.field))) return { ok: false, status: 400, error: issues.find(i => i.field)?.problem ?? 'Check required fields and value types.' };
    // Do not present the old model review or quality assessment as verification of a human revision.
    const review = { verdict: 'fail' as const, model: 'Human edit', notes: 'This draft was edited after model review. Check the changed claims and sources before approving. The original result and review remain in version history.' };
    const previous = run.editHistory ?? [];
    // Preserve the first model result and the recent revisions within Mongo's document limit.
    const history = [...(previous.length >= 20 ? [previous[0], ...previous.slice(-18)] : previous), { revision: parsed.data.revision, output: run.output, issues: run.issues, review: run.review, quality: run.quality, editedAt: new Date(), editedBy: viewer.userId }];
    const saved = await aiTransaction(async session => {
        const result = await JobRun.updateOne(scope, {
            $set: { output: next, issues, review, editHistory: history }, $unset: { quality: 1 }, $inc: { editorRevision: 1 },
        }, { session });
        if (!result.modifiedCount) return false;
        await Job.updateOne({ _id: jobId, organizationId: viewer.organizationId }, { $push: { events: { action: 'result_edited', at: new Date(), userId: viewer.userId, note: `Run ${run._id} revised to version ${parsed.data.revision + 1}.` } } }, { session });
        return true;
    });
    if (!saved) return { ok: false, status: 409, error: 'This result changed while you were editing. Refresh and compare your changes.' };
    const updated = await getJob(viewer, jobId, parsed.data.runId);
    return updated ? { ok: true, job: updated } : { ok: false, status: 404, error: 'Work not found.' };
}
