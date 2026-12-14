import { suggestedEmployeeName } from './employeeIdentity';

/**
 * The name a role's organization-wide teammate starts with: the per-company name that role already carries on the most
 * companies (so people keep seeing a familiar name), else a stable suggestion. Names already taken by another role are
 * skipped so two teammates never share a name.
 */
export function initialTeammateName(role: string, organizationId: string, existing: (string | null | undefined)[], taken: Set<string>) {
  const counts = new Map<string, number>();
  for (const name of existing) if (name && !taken.has(name)) counts.set(name, (counts.get(name) ?? 0) + 1);
  const best = [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0];
  if (best) return best;
  for (let attempt = 0; attempt < 2048; attempt++) { const name = suggestedEmployeeName(`${organizationId}:${role}`, attempt); if (!taken.has(name)) return name; }
  return suggestedEmployeeName(`${organizationId}:${role}:${Date.now()}`);
}

export function cleanTeammateName(raw: unknown) {
  if (typeof raw !== 'string') return null;
  const name = raw.replace(/\s+/g, ' ').trim();
  return name.length >= 2 && name.length <= 40 && /^[\p{L}\p{M}' .-]+$/u.test(name) ? name : null;
}
