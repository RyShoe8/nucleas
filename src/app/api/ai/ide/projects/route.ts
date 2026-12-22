import { NextRequest } from 'next/server';
import { requireOrganizationAccess } from '@/lib/ai/control/access';
import { aiError } from '@/lib/ai/control/http';
import Project from '@/lib/models/Project';
import { canUserContributeToProject } from '@/lib/utils/projectTeam';
import { noStoreJson } from '@/lib/api/noStoreJson';
export const dynamic = 'force-dynamic';
export async function GET(request: NextRequest) {
  try {
    const access = await requireOrganizationAccess(request);
    const rows = await Project.find({ userId: { $in: access.ownerIds } })
      .select('name assignedToEmployeeIds assignedToEmployeeId tasks.assignedToEmployeeIds tasks.assignedToEmployeeId')
      .sort({ _id: -1 }).limit(100).maxTimeMS(3000).lean();
    return noStoreJson({ projects: rows.filter(project => canUserContributeToProject(project, access.employeeId, access.canManage))
      .map(project => ({ id: String(project._id), name: project.name })), limited: rows.length === 100 });
  } catch (error) { return aiError(error); }
}
