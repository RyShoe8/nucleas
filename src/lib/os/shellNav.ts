import type { TeamRole } from '@/lib/companies/teamRoles';

/** The six team spaces in the rail. One space can hold several roles (Creative holds design and video too). */
export const TEAM_SPACES = [
  { id: 'marketing', label: 'Marketing', roles: ['marketing'] },
  { id: 'content', label: 'Content', roles: ['content'] },
  { id: 'creative', label: 'Creative', roles: ['creative', 'design', 'video'] },
  { id: 'engineering', label: 'Engineering', roles: ['engineering'] },
  { id: 'support', label: 'Support', roles: ['support'] },
  { id: 'operations', label: 'Operations', roles: ['operations'] },
] as const satisfies readonly { id: string; label: string; roles: readonly TeamRole[] }[];
export type TeamSpaceId = typeof TEAM_SPACES[number]['id'];

/** Work payload for a team space: every company's work for those roles. */
export function teamSpacePayload(id: TeamSpaceId) {
  const space = TEAM_SPACES.find(s => s.id === id)!;
  return { role: space.roles.join(','), space: space.id };
}

/** A role filter may name several roles separated by commas. An empty filter matches everything. */
export function roleMatches(filter: string | undefined, role: string | undefined) {
  if (!filter) return true;
  return filter.split(',').includes(role ?? '');
}

export type NavKey = 'office' | 'needs' | 'companies' | 'comms' | 'settings' | `team:${TeamSpaceId}` | null;
/** Which rail entry the window on screen belongs to, so the rail can show where you are. */
export function navKeyFor(atHome: boolean, active?: { moduleId: string; payload?: Record<string, string> }): NavKey {
  if (atHome || !active) return 'office';
  const p = active.payload ?? {};
  if (active.moduleId === 'work' && p.view === 'review') return 'needs';
  if (active.moduleId === 'work' && p.space && TEAM_SPACES.some(s => s.id === p.space)) return `team:${p.space as TeamSpaceId}`;
  if (active.moduleId === 'companies' || active.moduleId === 'company') return 'companies';
  if (active.moduleId === 'comms') return 'comms';
  if (active.moduleId === 'settings') return 'settings';
  return null;
}
