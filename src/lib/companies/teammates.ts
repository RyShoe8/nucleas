import 'server-only';
import { Types } from 'mongoose';
import { Teammate } from '@/lib/models/Teammate';
import { CompanyTeam } from '@/lib/models/CompanyTeam';
import { TEAM, TEAM_ROLES, type TeamRole } from './teamRoles';
import { cleanTeammateName, initialTeammateName } from './teammateNames';
import { cleanLook } from '@/lib/office/look';

export interface TeammateView { id: string; role: TeamRole; roleName: string; name: string; remit: string; active: boolean; showBreaks: boolean; look: unknown }

/**
 * The organization's teammates, one per role, created on first use. Creation is the migration from per-company
 * identities: each role keeps the name it already carries on most companies. Safe when several requests race.
 */
export async function orgTeammates(organizationId: Types.ObjectId): Promise<Record<TeamRole, TeammateView>> {
  let rows = await Teammate.find({ organizationId }).lean();
  const missing = TEAM_ROLES.filter(role => !rows.some(r => r.role === role));
  if (missing.length) {
    const briefs = await CompanyTeam.find({ organizationId, role: { $in: missing } }).select('role identityName').lean();
    const taken = new Set(rows.map(r => r.name));
    for (const role of missing) {
      const name = initialTeammateName(role, String(organizationId), briefs.filter(b => b.role === role).map(b => b.identityName), taken);
      taken.add(name);
      await Teammate.updateOne({ organizationId, role }, { $setOnInsert: { name } }, { upsert: true }).catch(error => { if ((error as { code?: number }).code !== 11000) throw error; });
    }
    rows = await Teammate.find({ organizationId }).lean();
  }
  return Object.fromEntries(TEAM_ROLES.map(role => {
    const r = rows.find(x => x.role === role)!;
    return [role, { id: String(r._id), role, roleName: TEAM[role].name, name: r.name, remit: TEAM[role].remit, active: TEAM[role].active, showBreaks: r.showBreaks !== false, look: r.look ?? null }];
  })) as Record<TeamRole, TeammateView>;
}

/** Just the names, for labelling work and requests. */
export async function teammateNames(organizationId: Types.ObjectId): Promise<Record<TeamRole, string>> {
  const all = await orgTeammates(organizationId);
  return Object.fromEntries(TEAM_ROLES.map(role => [role, all[role].name])) as Record<TeamRole, string>;
}

export async function updateTeammate(organizationId: Types.ObjectId, userId: string, role: unknown, body: { name?: unknown; showBreaks?: unknown; look?: unknown }) {
  if (!TEAM_ROLES.includes(role as TeamRole)) return { ok: false as const, status: 400, error: 'Choose a teammate.' };
  const set: Record<string, unknown> = { updatedBy: new Types.ObjectId(userId) };
  if (body.name !== undefined) {
    const name = cleanTeammateName(body.name);
    if (!name) return { ok: false as const, status: 400, error: 'Use a name of 2 to 40 letters.' };
    if (await Teammate.exists({ organizationId, name, role: { $ne: role } })) return { ok: false as const, status: 409, error: `Another teammate is already called ${name}.` };
    set.name = name;
  }
  if (typeof body.showBreaks === 'boolean') set.showBreaks = body.showBreaks;
  if (body.look !== undefined) {
    const look = body.look === null ? null : cleanLook(body.look);
    if (body.look !== null && !look) return { ok: false as const, status: 400, error: 'That look could not be saved.' };
    set.look = look;
  }
  await orgTeammates(organizationId);
  await Teammate.updateOne({ organizationId, role }, { $set: set });
  return { ok: true as const };
}
