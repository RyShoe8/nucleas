import type { TeamRole } from '@/lib/companies/teamRoles';

/** The six team spaces in the rail. One space can hold several roles (Creative holds design and video too). */
export const TEAM_SPACES = [
  { id: 'marketing', label: 'Marketing', roles: ['marketing'], color: '#e2603e', about: 'Audience growth, links, campaigns and brand voice.', tools: ['marketing', 'growth', 'mail'] },
  { id: 'content', label: 'Content', roles: ['content'], color: '#3d7fe0', about: 'Articles, reviews and social posts.', tools: ['content'] },
  { id: 'creative', label: 'Creative', roles: ['creative', 'design', 'video'], color: '#c0569e', about: 'Product design, brand assets and video.', tools: ['video', 'audio', 'animation', 'three-d'] },
  { id: 'engineering', label: 'Engineering', roles: ['engineering'], color: '#169c9c', about: 'Code, architecture and delivery.', tools: ['building'] },
  { id: 'support', label: 'Support', roles: ['support'], color: '#d39a1f', about: 'Customer conversations across channels.', tools: ['comms'] },
  { id: 'operations', label: 'Operations', roles: ['operations'], color: '#6f8091', about: 'Spend, efficiency and workflow health.', tools: ['ai-spend', 'ai-budgets', 'ai-routing', 'integrations', 'tools'] },
] as const satisfies readonly { id: string; label: string; roles: readonly TeamRole[]; color: string; about: string; tools: readonly string[] }[];
export type TeamSpaceId = typeof TEAM_SPACES[number]['id'];

/** Work payload for a team space's full work list: every company's work for those roles. */
export function teamSpacePayload(id: TeamSpaceId) {
  const space = TEAM_SPACES.find(s => s.id === id)!;
  return { role: space.roles.join(','), space: space.id };
}

/** The team space a teammate's role belongs to. */
export function spaceForRole(role: string | undefined) {
  return TEAM_SPACES.find(s => (s.roles as readonly string[]).includes(role ?? ''));
}

/** A role filter may name several roles separated by commas. An empty filter matches everything. */
export function roleMatches(filter: string | undefined, role: string | undefined) {
  if (!filter) return true;
  return filter.split(',').includes(role ?? '');
}

/** The team a tool (Content, Video, Building…) belongs to. The team page passes its own space; otherwise the first team that lists the tool. */
export function spaceForTool(moduleId: string, payload?: Record<string, string>) {
  if (moduleId === 'comms') return undefined;
  if (moduleId === 'mail' && payload?.space === 'support') return spaceForRole('support');
  const own = TEAM_SPACES.find(s => s.id === payload?.space && (s.tools as readonly string[]).includes(moduleId));
  return own ?? TEAM_SPACES.find(s => (s.tools as readonly string[]).includes(moduleId));
}

export type NavKey = 'office' | 'needs' | 'companies' | 'comms' | 'meeting' | 'settings' | `team:${TeamSpaceId}` | null;
/** Which rail entry the window on screen belongs to, so the rail can show where you are. */
export function navKeyFor(atHome: boolean, active?: { moduleId: string; payload?: Record<string, string> }): NavKey {
  if (atHome || !active) return 'office';
  const p = active.payload ?? {};
  if (active.moduleId === 'work' && p.view === 'review') return 'needs';
  if ((active.moduleId === 'work' || active.moduleId === 'team-space') && p.space && TEAM_SPACES.some(s => s.id === p.space)) return `team:${p.space as TeamSpaceId}`;
  if (active.moduleId === 'desk' || active.moduleId === 'job') { const s = spaceForRole(p.role); if (s) return `team:${s.id}`; }
  if (active.moduleId === 'companies' || active.moduleId === 'company') return 'companies';
  if (active.moduleId === 'meeting') return 'meeting';
  if (active.moduleId === 'comms') return 'comms';
  if (active.moduleId === 'settings') return 'settings';
  const tool = spaceForTool(active.moduleId, p);
  return tool ? `team:${tool.id}` : null;
}
