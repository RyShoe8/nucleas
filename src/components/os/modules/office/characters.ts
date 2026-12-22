import { TEAM_ROLES, TEAM } from '@/lib/companies/teamRoles';

export const CHARACTER_BASES = ['design', 'creative', 'engineering', 'support', 'operations', 'marketing'] as const;
// Keep the six illustration bases stable: adding a role must not change existing employees’ looks.
export const CHARACTER_ROLES = TEAM_ROLES.filter(role => TEAM[role].active);

