import 'server-only';
import { Types } from 'mongoose';
import { OfficeCollaboration } from '@/lib/models/OfficeCollaboration';
import Employee from '@/lib/models/Employee';
import { Job } from '@/lib/models/Job';
import { CompanyTeam } from '@/lib/models/CompanyTeam';
import { getCompanyProfile, type CompanyViewer } from '@/lib/companies/companyProfile';
import { teamRoleFor } from '@/lib/companies/teamRoles';
import { officeRosterFilter } from './roster';
import type { DeskCollaboration } from '@/components/os/modules/office/officeSimulation';

export const REVIEW_PRESENCE_MS = 90_000;
export type CollaborationCommand = { action: 'begin' | 'heartbeat' | 'end'; sessionId: string; jobId: string };

export async function reviewPresence(viewer: CompanyViewer, input: CollaborationCommand, now = new Date()): Promise<boolean> {
    const scope = { organizationId: viewer.organizationId, userId: new Types.ObjectId(viewer.userId) };
    if (input.action === 'end') {
        await OfficeCollaboration.deleteOne({ ...scope, sessionId: input.sessionId });
        return false;
    }
    const [job, human] = await Promise.all([
        Job.findOne({ _id: input.jobId, organizationId: viewer.organizationId, status: { $nin: ['archived', 'rejected'] } }).select('companyId teamRole assignedMemberId request design.title design.skill design.category').lean(),
        Employee.findOne({ ...officeRosterFilter(String(viewer.organizationId)), userId: scope.userId }).select('_id').lean(),
    ]);
    if (!job || !human || !await getCompanyProfile(viewer, String(job.companyId))) {
        await OfficeCollaboration.deleteOne({ ...scope, sessionId: input.sessionId });
        return false;
    }
    const role = teamRoleFor(job);
    const primary = await CompanyTeam.findOne({ organizationId: viewer.organizationId, companyId: job.companyId, role }).select('specialists').lean();
    const specialist = primary?.specialists?.find(s => String(s._id) === String(job.assignedMemberId));
    if (job.assignedMemberId && String(job.assignedMemberId) !== String(primary?._id) && !specialist?.active) return false;
    const expiresAt = new Date(now.getTime() + REVIEW_PRESENCE_MS);
    if (input.action === 'heartbeat') {
        // An older window must not steal the person back from a newer review.
        const updated = await OfficeCollaboration.updateOne({ ...scope, sessionId: input.sessionId, jobId: input.jobId, expiresAt: { $gt: now } }, { $set: { expiresAt } });
        return updated.matchedCount > 0;
    }
    const values = { ...scope, employeeId: human._id, companyId: job.companyId, jobId: job._id, sessionId: input.sessionId,
        virtualId: `${job.companyId}:${specialist ? specialist._id : role}`, title: String(job.design?.title || 'Reviewing work').slice(0, 160), expiresAt };
    try { await OfficeCollaboration.updateOne(scope, { $set: values }, { upsert: true }); }
    catch (error) { if ((error as { code?: number }).code !== 11000) throw error; await OfficeCollaboration.updateOne(scope, { $set: values }); }
    return true;
}

export async function activeDeskCollaborations(organizationId: Types.ObjectId, now = new Date()): Promise<DeskCollaboration[]> {
    const rows = await OfficeCollaboration.find({ organizationId, expiresAt: { $gt: now } }).sort({ employeeId: 1 }).select('employeeId companyId jobId virtualId title expiresAt').lean();
    return rows.map(row => ({ humanId: `human:${row.employeeId}`, virtualId: row.virtualId, companyId: String(row.companyId), jobId: String(row.jobId), title: row.title, expiresAt: row.expiresAt.getTime() }));
}
