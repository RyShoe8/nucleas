import type { TeamRole } from '@/lib/companies/teamRoles';

/** Something a team uses that lives in another window. */
export interface TeamTool { label: string; about: string; moduleId: string; payload?: Record<string, string> }
/** The six team spaces in the rail. One space can hold several roles (Creative holds design and video too). `setup` names the tab with the team's own workspace. */
export const TEAM_SPACES = [
  { id: 'marketing', label: 'Marketing', roles: ['marketing'], color: '#e2603e', about: 'Audience growth, links, campaigns and brand voice.', setup: 'Plan and setup', tools: [{ label: 'Email', about: 'Read and answer email', moduleId: 'comms', payload: { view: 'email' } }] },
  { id: 'content', label: 'Content', roles: ['content'], color: '#3d7fe0', about: 'Articles, reviews and social posts.', setup: 'Articles and posts', tools: [] },
  { id: 'creative', label: 'Creative', roles: ['creative', 'design', 'video'], color: '#c0569e', about: 'Product design, brand assets and video.', tools: [
    { label: 'Video Studio', about: 'Create and edit video', moduleId: 'video' }, { label: 'Audio Studio', about: 'Narration, music and sound', moduleId: 'audio' },
    { label: 'Animation Studio', about: 'Animated assets and GIFs', moduleId: 'animation' }, { label: '3D Studio', about: 'Import, edit and export 3D models', moduleId: 'three-d' }] },
  { id: 'engineering', label: 'Engineering', roles: ['engineering'], color: '#169c9c', about: 'Code, architecture and delivery.', setup: 'Code changes', tools: [] },
  { id: 'support', label: 'Support', roles: ['support'], color: '#d39a1f', about: 'Customer conversations across channels.', tools: [{ label: 'Comms', about: 'Email, social replies and direct messages', moduleId: 'comms' }] },
  { id: 'operations', label: 'Operations', roles: ['operations'], color: '#6f8091', about: 'Spend, efficiency and workflow health.', tools: [
    { label: 'AI spend', about: 'What each model and job cost', moduleId: 'settings', payload: { section: 'spend' } }, { label: 'AI budgets', about: 'Limits, balances and alerts', moduleId: 'settings', payload: { section: 'budgets' } },
    { label: 'AI engine', about: 'Models and routing', moduleId: 'settings', payload: { section: 'engine' } }, { label: 'Connections', about: 'Every company\'s connected accounts', moduleId: 'company', payload: { section: 'connections' } },
    { label: 'Tools', about: 'Screenshots, recording and Ad Manager', moduleId: 'tools' }] },
] as const satisfies readonly { id: string; label: string; roles: readonly TeamRole[]; color: string; about: string; setup?: string; tools: readonly TeamTool[] }[];
export type TeamSpaceId = typeof TEAM_SPACES[number]['id'];

/** Places inside a window that people look for by name. Search and the command list open them directly. */
export const PLACES: readonly (TeamTool & { permission?: 'admin' })[] = [
  { label: 'Meetings', about: 'Comms', moduleId: 'comms', payload: { view: 'meetings' } },
  { label: 'Email', about: 'Comms', moduleId: 'comms', payload: { view: 'email' } },
  { label: 'This week', about: 'Companies · every company\'s numbers', moduleId: 'company', payload: { view: 'week' } },
  { label: 'Connections', about: 'Companies · integrations and accounts', moduleId: 'company', payload: { section: 'connections' } },
  { label: 'Marketing plan', about: 'Marketing team', moduleId: 'team-space', payload: { space: 'marketing', tab: 'setup', view: 'plan' } },
  { label: 'Email monitoring', about: 'Marketing team', moduleId: 'team-space', payload: { space: 'marketing', tab: 'setup', view: 'inboxes' } },
  { label: 'Brand assets', about: 'Marketing team', moduleId: 'team-space', payload: { space: 'marketing', tab: 'setup', view: 'assets' } },
  { label: 'Articles', about: 'Content team', moduleId: 'team-space', payload: { space: 'content', tab: 'setup', view: 'articles' } },
  { label: 'Update posts', about: 'Content team', moduleId: 'team-space', payload: { space: 'content', tab: 'setup', view: 'updates' } },
  { label: 'Game integrator', about: 'Content team', moduleId: 'team-space', payload: { space: 'content', tab: 'setup', view: 'games' } },
  { label: 'Code changes', about: 'Engineering team · building', moduleId: 'team-space', payload: { space: 'engineering', tab: 'setup' } },
  { label: 'Video Studio', about: 'Tools', moduleId: 'video' }, { label: 'Audio Studio', about: 'Tools', moduleId: 'audio' },
  { label: 'Animation Studio', about: 'Tools', moduleId: 'animation' }, { label: '3D Studio', about: 'Tools', moduleId: 'three-d' },
  { label: 'AI spend', about: 'Settings', moduleId: 'settings', payload: { section: 'spend' }, permission: 'admin' },
  { label: 'AI budgets', about: 'Settings', moduleId: 'settings', payload: { section: 'budgets' }, permission: 'admin' },
  { label: 'AI engine', about: 'Settings', moduleId: 'settings', payload: { section: 'engine' }, permission: 'admin' },
];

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

/** The team whose tool is on screen: the team that opened it, or Creative for the studios. */
export function spaceForTool(moduleId: string, payload?: Record<string, string>) {
  const uses = (s: typeof TEAM_SPACES[number]) => (s.tools as readonly TeamTool[]).some(t => t.moduleId === moduleId);
  return TEAM_SPACES.find(s => s.id === payload?.space && uses(s)) ?? TEAM_SPACES.find(s => s.id === 'creative' && uses(s));
}

export type NavKey = 'office' | 'needs' | 'companies' | 'comms' | 'ask' | 'tools' | 'settings' | `team:${TeamSpaceId}` | null;
/** Which menu entry the window on screen belongs to, so the menu can show where you are. */
export function navKeyFor(atHome: boolean, active?: { moduleId: string; payload?: Record<string, string> }): NavKey {
  if (atHome || !active) return 'office';
  const p = active.payload ?? {};
  if (active.moduleId === 'work' && p.view === 'review') return 'needs';
  if ((active.moduleId === 'work' || active.moduleId === 'team-space') && p.space && TEAM_SPACES.some(s => s.id === p.space)) return `team:${p.space as TeamSpaceId}`;
  if (active.moduleId === 'work') return 'needs';
  if (active.moduleId === 'desk' || active.moduleId === 'job') { const s = spaceForRole(p.role); if (s) return `team:${s.id}`; }
  if (active.moduleId === 'company') return 'companies';
  if (active.moduleId === 'assistant') return 'ask';
  if (active.moduleId === 'comms' || active.moduleId === 'tools' || active.moduleId === 'settings') return active.moduleId;
  const tool = spaceForTool(active.moduleId, p);
  return tool ? `team:${tool.id}` : null;
}
