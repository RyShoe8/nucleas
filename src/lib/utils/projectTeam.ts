import { getClientTeamEmployeeIds, type ClientTeamSource } from '@/lib/utils/clientTeam';

export type ProjectTeamSource = {
  assignedToEmployeeIds?: unknown[];
  assignedToEmployeeId?: unknown;
  tasks?: Array<{
    assignedToEmployeeIds?: unknown[];
    assignedToEmployeeId?: unknown;
  }>;
};

function normalizeEmployeeId(id: unknown): string | null {
  if (id == null || id === '') return null;
  if (typeof id === 'string') return id;
  if (typeof id === 'object' && id !== null && 'toString' in id) {
    return (id as { toString(): string }).toString();
  }
  return String(id);
}

/** Employee IDs on the project team (assignedToEmployeeIds + legacy single field). */
export function getProjectTeamEmployeeIds(project: ProjectTeamSource): Set<string> {
  const ids = new Set<string>();
  const fromArray = project.assignedToEmployeeIds ?? [];
  for (const id of fromArray) {
    const normalized = normalizeEmployeeId(id);
    if (normalized) ids.add(normalized);
  }
  if (ids.size === 0) {
    const legacy = normalizeEmployeeId(project.assignedToEmployeeId);
    if (legacy) ids.add(legacy);
  }
  return ids;
}

export function isEmployeeOnProjectTeam(
  project: ProjectTeamSource,
  employeeId: string | unknown
): boolean {
  const normalized = normalizeEmployeeId(employeeId);
  if (!normalized) return false;
  return getProjectTeamEmployeeIds(project).has(normalized);
}

/** True when the user may create tasks or content on this project. */
export function canUserContributeToProject(
  project: ProjectTeamSource,
  employeeId: string | null | undefined,
  isManagerOrAdmin: boolean
): boolean {
  if (isManagerOrAdmin) return true;
  if (!employeeId) return false;
  if (isEmployeeOnProjectTeam(project, employeeId)) return true;
  return (project.tasks ?? []).some((task) => getTaskAssigneeEmployeeIds(task).includes(employeeId));
}

/** Returns all assignee employee IDs on a task (array + legacy single field). */
export function getTaskAssigneeEmployeeIds(task: {
  assignedToEmployeeIds?: unknown[];
  assignedToEmployeeId?: unknown;
}): string[] {
  const ids: string[] = [];
  const fromArray = task.assignedToEmployeeIds ?? [];
  for (const id of fromArray) {
    const normalized = normalizeEmployeeId(id);
    if (normalized) ids.push(normalized);
  }
  if (ids.length === 0) {
    const legacy = normalizeEmployeeId(task.assignedToEmployeeId);
    if (legacy) ids.push(legacy);
  }
  return ids;
}

/** Union project team with linked client team (for client hub / client-linked projects). */
export function mergeProjectTeamWithClient(
  project: ProjectTeamSource,
  client?: ClientTeamSource | null
): ProjectTeamSource {
  if (!client) return project;
  const clientIds = getClientTeamEmployeeIds(client);
  if (clientIds.size === 0) return project;
  const projectIds = getProjectTeamEmployeeIds(project);
  const merged = [...new Set([...projectIds, ...clientIds])];
  if (merged.length === projectIds.size && projectIds.size > 0) return project;
  if (merged.length === 0) return project;
  return {
    ...project,
    assignedToEmployeeIds: merged,
    assignedToEmployeeId: merged[0],
  };
}

/** True when a task is assigned to the employee (IDs array, legacy ID, or legacy name). */
export function isTaskAssignedToEmployee(
  task: {
    assignedTo?: string;
    assignedToEmployeeIds?: unknown[];
    assignedToEmployeeId?: unknown;
  },
  employee: { _id: { toString(): string } | string; name: string }
): boolean {
  const employeeId =
    typeof employee._id === 'string' ? employee._id : employee._id.toString();
  if (getTaskAssigneeEmployeeIds(task).includes(employeeId)) return true;
  return !!(task.assignedTo && task.assignedTo === employee.name);
}

export type TaskAssigneeIssue = {
  message: string;
  taskIndex: number;
  taskName: string;
  assigneeId: string;
};

type TaskAssigneeFields = {
  name?: string;
  assignedTo?: string;
  assignedToEmployeeId?: unknown;
  assignedToEmployeeIds?: unknown[];
};

/** First task with an assignee not on the project team, if any. */
export function findTaskAssigneeOffProjectTeam(
  project: ProjectTeamSource,
  tasks: TaskAssigneeFields[]
): TaskAssigneeIssue | null {
  const message = 'Assignee must be on the project team';
  const teamIds = getProjectTeamEmployeeIds(project);
  for (let taskIndex = 0; taskIndex < tasks.length; taskIndex++) {
    const task = tasks[taskIndex];
    for (const assigneeId of getTaskAssigneeEmployeeIds(task)) {
      if (!teamIds.has(assigneeId)) {
        return {
          message,
          taskIndex,
          taskName: task.name?.trim() || 'Untitled Task',
          assigneeId,
        };
      }
    }
  }
  return null;
}

/** Returns an error message if any task assignee is not on the project team. */
export function validateTaskAssigneesOnProjectTeam(
  project: ProjectTeamSource,
  tasks: TaskAssigneeFields[]
): string | null {
  return findTaskAssigneeOffProjectTeam(project, tasks)?.message ?? null;
}

