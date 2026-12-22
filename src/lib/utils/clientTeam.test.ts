import { describe, expect, it } from 'vitest';
import { Types } from 'mongoose';
import { getClientTeamEmployeeIds, isEmployeeAssignedToClient, canUserAccessClient } from '@/lib/utils/clientTeam';

const employeeId = new Types.ObjectId();
const otherEmployeeId = new Types.ObjectId();

describe('client team helpers', () => {
  it('reads assignedToEmployeeIds and legacy single id', () => {
    const fromArray = getClientTeamEmployeeIds({
      assignedToEmployeeIds: [employeeId, otherEmployeeId],
    });
    expect(fromArray.has(employeeId.toString())).toBe(true);
    expect(fromArray.has(otherEmployeeId.toString())).toBe(true);

    const fromLegacy = getClientTeamEmployeeIds({
      assignedToEmployeeId: employeeId,
    });
    expect(fromLegacy.has(employeeId.toString())).toBe(true);
  });

  it('checks assignment and manager access', () => {
    const client = { assignedToEmployeeIds: [employeeId] };
    expect(isEmployeeAssignedToClient(client, employeeId)).toBe(true);
    expect(isEmployeeAssignedToClient(client, otherEmployeeId)).toBe(false);
    expect(
      canUserAccessClient(client, { userRole: 'Manager', employeeId: otherEmployeeId.toString() })
    ).toBe(true);
    expect(
      canUserAccessClient(client, { userRole: 'User', employeeId: employeeId.toString() })
    ).toBe(true);
    expect(
      canUserAccessClient(client, { userRole: 'User', employeeId: otherEmployeeId.toString() })
    ).toBe(false);
  });
});
