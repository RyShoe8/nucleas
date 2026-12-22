import { describe, expect, it } from 'vitest';
import { Types } from 'mongoose';
import { mergeProjectTeamWithClient, getProjectTeamEmployeeIds } from '@/lib/utils/projectTeam';

const projectEmployeeId = new Types.ObjectId();
const clientEmployeeId = new Types.ObjectId();

describe('mergeProjectTeamWithClient', () => {
  it('returns project unchanged when no client is provided', () => {
    const project = { assignedToEmployeeIds: [projectEmployeeId] };
    expect(mergeProjectTeamWithClient(project)).toBe(project);
  });

  it('unions project and client team IDs', () => {
    const project = { assignedToEmployeeIds: [projectEmployeeId] };
    const client = { assignedToEmployeeIds: [clientEmployeeId] };
    const merged = mergeProjectTeamWithClient(project, client);
    const ids = getProjectTeamEmployeeIds(merged);
    expect(ids.has(projectEmployeeId.toString())).toBe(true);
    expect(ids.has(clientEmployeeId.toString())).toBe(true);
    expect(ids.size).toBe(2);
  });
});
