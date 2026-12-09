import 'server-only';
import { Types } from 'mongoose';
import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose';
import { getCompanyProfile, isCompanyManager, type CompanyViewer } from '@/lib/companies/companyProfile';
import { createInstallationOctokit } from '@/lib/ai/githubAppClient';
import { AiProjectRepository } from '@/lib/models/AiProjectRepository';
import { BuildRequest } from '@/lib/models/BuildRequest';
import { decideMerge, type CheckState } from './mergeDecision';
import { notifyServerReady } from '@/lib/gameIntegrator/serverBuilds';

/**
 * Opt-in auto-confirm for Building, per company. When it is on, a finished
 * build opens its pull request by itself and the pull request is squash-merged
 * once GitHub reports it clean and every check has passed. A failed check, a
 * conflict or a closed pull request hands it back to a person.
 */
const settingsSchema = new Schema({
  organizationId: { type: Schema.Types.ObjectId, required: true },
  companyId: { type: Schema.Types.ObjectId, required: true },
  autoConfirm: { type: Boolean, default: false },
  updatedByUserId: { type: String, required: true },
}, { timestamps: true });
settingsSchema.index({ organizationId: 1, companyId: 1 }, { unique: true });
type Settings = InferSchemaType<typeof settingsSchema>;
export const BuildSettings: Model<Settings> = (mongoose.models.BuildSettings as Model<Settings>) || mongoose.model('BuildSettings', settingsSchema);

export async function autoConfirmFor(organizationId: Types.ObjectId | string, companyId: Types.ObjectId | string): Promise<boolean> {
  const row = await BuildSettings.findOne({ organizationId: new Types.ObjectId(String(organizationId)), companyId: new Types.ObjectId(String(companyId)) }).select('autoConfirm').lean();
  return row?.autoConfirm === true;
}

export async function readBuildSettings(viewer: CompanyViewer, companyId: string) {
  if (!(await getCompanyProfile(viewer, companyId))) return null;
  return { companyId, autoConfirm: await autoConfirmFor(viewer.organizationId, companyId), canManage: isCompanyManager(viewer) };
}

export async function saveBuildSettings(viewer: CompanyViewer, companyId: string, autoConfirm: boolean) {
  if (!isCompanyManager(viewer)) return { ok: false as const, status: 403, error: 'Only managers can change auto-confirm.' };
  if (!(await getCompanyProfile(viewer, companyId))) return { ok: false as const, status: 404, error: 'Company not found.' };
  await BuildSettings.updateOne(
    { organizationId: viewer.organizationId, companyId: new Types.ObjectId(companyId) },
    { $set: { autoConfirm, updatedByUserId: viewer.userId } },
    { upsert: true },
  );
  return { ok: true as const, autoConfirm };
}

const event = (action: string, note?: string) => ({ at: new Date(), action, ...(note ? { note: note.slice(0, 500) } : {}) });

/** Cron: merge auto-confirmed pull requests whose checks are green; hand back the ones that are not. */
export async function advanceAutoMerges(limit = 10): Promise<{ merged: number; handedBack: number }> {
  const open = await BuildRequest.find({ status: 'pr_opened', autoConfirm: true, 'pullRequest.autoMerge': { $ne: false } })
    .sort({ updatedAt: 1 }).limit(limit).lean();
  let merged = 0; let handedBack = 0;
  for (const doc of open) {
    const pr = doc.pullRequest;
    if (!pr?.number || !doc.repository) continue;
    const { owner, repo } = doc.repository;
    try {
      const binding = await AiProjectRepository.findOne({ organizationId: String(doc.organizationId), projectId: doc.projectId }).select('installationId').lean<{ installationId?: string | null }>();
      if (!binding?.installationId) continue;
      const octokit = createInstallationOctokit(binding.installationId);
      const pull = await octokit.pulls.get({ owner, repo, pull_number: pr.number });
      const [runs, statuses] = await Promise.all([
        octokit.checks.listForRef({ owner, repo, ref: pull.data.head.sha, per_page: 100 }),
        octokit.repos.getCombinedStatusForRef({ owner, repo, ref: pull.data.head.sha }),
      ]);
      const checks: CheckState[] = [
        ...runs.data.check_runs.map((r) => ({ name: r.name, done: r.status === 'completed', ok: r.status === 'completed' && ['success', 'neutral', 'skipped'].includes(r.conclusion ?? '') })),
        ...statuses.data.statuses.map((s) => ({ name: s.context, done: s.state !== 'pending', ok: s.state === 'success' })),
      ];
      const decision = decideMerge({
        merged: pull.data.merged, state: pull.data.state, mergeableState: pull.data.mergeable_state, openedAt: new Date(pull.data.created_at), checks, now: new Date(),
      });
      if (decision.action === 'wait') continue;
      if (decision.action === 'already_merged') {
        await BuildRequest.updateOne({ _id: doc._id, status: 'pr_opened' }, { $set: { status: 'merged', 'pullRequest.mergedAt': new Date() }, $push: { events: event('merged', 'Merged on GitHub') } });
        merged++;
        if (doc.gameIntegrator?.slug && pr.url) await notifyServerReady(String(doc._id), pr.url).catch(() => undefined);
        continue;
      }
      if (decision.action === 'hand_back') {
        await BuildRequest.updateOne({ _id: doc._id }, { $set: { 'pullRequest.autoMerge': false }, $push: { events: event('auto_merge_stopped', decision.reason) } });
        handedBack++;
        continue;
      }
      await octokit.pulls.merge({ owner, repo, pull_number: pr.number, merge_method: 'squash', sha: pull.data.head.sha });
      await BuildRequest.updateOne({ _id: doc._id, status: 'pr_opened' }, { $set: { status: 'merged', 'pullRequest.mergedAt': new Date() }, $push: { events: event('merged', 'Auto-confirmed: checks passed') } });
      merged++;
      if (doc.gameIntegrator?.slug && pr.url) await notifyServerReady(String(doc._id), pr.url).catch(() => undefined);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'unknown';
      await BuildRequest.updateOne({ _id: doc._id }, { $push: { events: event('auto_merge_error', `GitHub: ${message}`) } });
    }
  }
  return { merged, handedBack };
}
