import 'server-only';
import { Types } from 'mongoose';
import { listCompanyProfiles, type CompanyViewer } from '@/lib/companies/companyProfile';
import { Job, JobRun } from '@/lib/models/Job';
import { JobAttentionDismissal } from '@/lib/models/JobAttentionDismissal';

export async function jobAttentionStates(viewer: CompanyViewer, jobs: { id: string; latestRunId?: string }[]) {
  const saved = jobs.length ? await JobAttentionDismissal.find({ organizationId: viewer.organizationId,
    userId: viewer.userId, jobId: { $in: jobs.map(j => new Types.ObjectId(j.id)) } }).lean() : [];
  const byId = new Map(saved.map(d => [String(d.jobId), d]));
  return new Map(jobs.map(j => {
    const attentionRunToken = j.latestRunId ?? 'not-run';
    const dismissal = byId.get(j.id);
    // After a new run, items that have not changed since the dismissal stay hidden; only newer ones come back.
    const at = dismissal?.updatedAt ?? dismissal?.createdAt;
    return [j.id, { attentionRunToken, attentionDismissed: dismissal?.runToken === attentionRunToken, ...(at ? { attentionDismissedAt: new Date(at).toISOString() } : {}) }];
  }));
}

export async function setJobAttention(viewer: CompanyViewer, jobId: string, runToken: unknown, restore = false) {
  if (!Types.ObjectId.isValid(jobId)) return { ok: false as const, status: 404, error: 'Work not found.' };
  const companies = await listCompanyProfiles(viewer);
  const job = await Job.findOne({ _id: jobId, organizationId: viewer.organizationId,
    companyId: { $in: companies.map(c => new Types.ObjectId(c.id)) } }).select('_id').lean();
  if (!job) return { ok: false as const, status: 404, error: 'Work not found.' };
  const scope = { organizationId: viewer.organizationId, userId: viewer.userId, jobId: job._id };
  if (restore) { await JobAttentionDismissal.deleteOne(scope); return { ok: true as const }; }
  const latest = await JobRun.findOne({ organizationId: viewer.organizationId, jobId: job._id }).sort({ createdAt: -1, _id: -1 }).select('_id').lean();
  const currentToken = latest ? String(latest._id) : 'not-run';
  if (runToken !== currentToken) return { ok: false as const, status: 409, error: 'A new run has started. Refresh and review it before dismissing.' };
  // A run starting after this check has a different token and remains visible.
  await JobAttentionDismissal.updateOne(scope, { $set: { runToken: currentToken } }, { upsert: true, runValidators: true });
  return { ok: true as const };
}
