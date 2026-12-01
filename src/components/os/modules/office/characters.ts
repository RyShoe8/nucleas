import { TEAM_ROLES, TEAM, type TeamRole } from '@/lib/companies/teamRoles';
import type { MemberState } from './officeState';

export const CHARACTER_BASES = ['design', 'creative', 'engineering', 'support', 'operations', 'marketing'] as const;
// Keep the six illustration bases stable: adding a role must not change existing employees’ looks.
export const CHARACTER_ROLES = TEAM_ROLES.filter(role => TEAM[role].active);
/** Characters are independent of furniture and business status. Tester remains unstaffed. */
export const CHARACTER_ART = Object.fromEntries(CHARACTER_BASES.map(role => [role, {
    idle: `/office/characters/${role}-idle.webp`,
    walking: `/office/characters/${role}-walking.gif`,
}])) as Record<typeof CHARACTER_BASES[number], { idle: string; walking: string }>;

export function characterArt(role: TeamRole, _state: MemberState, walking = false): string | null {
    if (role === 'tester') return null;
    const base = role === 'content' || role === 'video' ? 'creative' : role;
    return walking ? CHARACTER_ART[base].walking : CHARACTER_ART[base].idle;
}
