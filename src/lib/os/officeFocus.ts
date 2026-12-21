import { spaceForRole, spaceForTool, TEAM_SPACES } from './shellNav';

/** Where your office character goes: your own desk, a teammate's desk, a team pod, a company poster,
 *  a meeting room or a leisure spot you clicked in the office. Everyone in the organization sees it. */
export type OfficeFocus = string;
export const LEISURE = ['coffee', 'water', 'couch', 'pool', 'watch'] as const;
export type Leisure = typeof LEISURE[number];
const ID = /^[a-f0-9]{24}$/i;
export const FOCUS_PATTERN = /^(?:desk|showcase|room:(?:board|huddle)|mate:[a-z]{2,20}|team:[a-z]{2,20}|company:[a-f0-9]{24}|play:(?:coffee|water|couch|pool|watch))$/;

/** Maps the view on screen to a place in the office. */
export function officeFocusFor(atHome: boolean, active?: { moduleId: string; payload?: Record<string, string> }, leisure?: Leisure | null): OfficeFocus {
  if (atHome || !active || active.moduleId === 'office') return leisure ? `play:${leisure}` : 'desk';
  const p = active.payload ?? {};
  if ((active.moduleId === 'desk' || active.moduleId === 'job') && spaceForRole(p.role)) return `mate:${p.role}`;
  if ((active.moduleId === 'work' || active.moduleId === 'team-space') && TEAM_SPACES.some(s => s.id === p.space)) return `team:${p.space}`;
  if (active.moduleId === 'meeting' || (active.moduleId === 'team' && p.view === 'meeting')) return 'room:board';
  if (active.moduleId === 'comms' && (p.roomTopic !== undefined || p.room)) return 'room:huddle';
  if (active.moduleId === 'company' && ID.test(p.companyId ?? '')) return `company:${p.companyId}`;
  if (active.moduleId === 'team' && ID.test(p.companyId ?? '')) return `company:${p.companyId}`;
  if (active.moduleId === 'companies') return 'showcase';
  const tool = spaceForTool(active.moduleId, p);
  return tool ? `team:${tool.id}` : 'desk';
}

/** The leisure spot you clicked in the 3D office. It holds while you stay on the office view. */
let leisure: Leisure | null = null;
const listeners = new Set<() => void>();
export function setOfficeLeisure(next: Leisure | null) { if (leisure === next) return; leisure = next; listeners.forEach(l => l()); }
export function officeLeisure() { return leisure; }
export function subscribeOfficeLeisure(fn: () => void) { listeners.add(fn); return () => { listeners.delete(fn); }; }

/** Tells the shared office where you are looking. Sends on change and every minute while you stay. */
export function sendOfficeFocus(target: OfficeFocus, send: typeof fetch = fetch) {
  return send('/api/os/office/studio', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'focus', target }), keepalive: true })
    .then(r => { if (r.ok) window.dispatchEvent(new Event('nucleas:office-changed')); return r.ok; })
    .catch(() => false);
}
