
export type ClientTeamSource = {
  assignedToEmployeeIds?: unknown[];
  assignedToEmployeeId?: unknown;
};

export type ClientListRole = 'Administrator' | 'Manager' | 'User';

export function normalizeEmployeeId(id: unknown): string | null {
  if (id == null || id === '') return null;
  if (typeof id === 'string') return id;
  if (typeof id === 'object' && id !== null && 'toString' in id) {
    return (id as { toString(): string }).toString();
  }
  return String(id);
}

/** Employee IDs assigned to this client (array + legacy single field). */
export function getClientTeamEmployeeIds(client: ClientTeamSource): Set<string> {
  const ids = new Set<string>();
  const fromArray = client.assignedToEmployeeIds ?? [];
  for (const id of fromArray) {
    const normalized = normalizeEmployeeId(id);
    if (normalized) ids.add(normalized);
  }
  if (ids.size === 0) {
    const legacy = normalizeEmployeeId(client.assignedToEmployeeId);
    if (legacy) ids.add(legacy);
  }
  return ids;
}

export function isEmployeeAssignedToClient(
  client: ClientTeamSource,
  employeeId: string | unknown
): boolean {
  const normalized = normalizeEmployeeId(employeeId);
  if (!normalized) return false;
  return getClientTeamEmployeeIds(client).has(normalized);
}

export function canUserAccessClient(
  client: ClientTeamSource,
  options: {
    userRole: ClientListRole | string;
    employeeId?: string | null;
  }
): boolean {
  if (options.userRole === 'Administrator' || options.userRole === 'Manager') {
    return true;
  }
  if (!options.employeeId) return false;
  return isEmployeeAssignedToClient(client, options.employeeId);
}

