/**
 * Who may do what in a Comms inbox. Pure, so the whole matrix is tested without a database.
 *
 * - Personal: only the owner, for everything. Administrators cannot read someone else's Personal inbox.
 * - Team: members read, claim, assign and reply; leads also manage members and sources. Only administrators create
 *   Team inboxes; they can manage membership and sources of any Team inbox without reading it, and join it like
 *   anyone else when they want to read it.
 */

export type InboxRole = 'owner' | 'lead' | 'member';
export type ViewerRole = 'Administrator' | 'Manager' | 'User';

export interface InboxForAccess {
  kind: 'personal' | 'team';
  ownerUserId?: unknown;
  members?: { userId: unknown; role: 'lead' | 'member' }[] | null;
}

export interface ViewerForAccess {
  userId: string;
  role: ViewerRole;
}

const same = (a: unknown, b: string) => a != null && String(a) === b;

/** The viewer's own role in the inbox, or null when they are not in it. */
export function inboxRole(inbox: InboxForAccess, viewer: ViewerForAccess): InboxRole | null {
  if (inbox.kind === 'personal') return same(inbox.ownerUserId, viewer.userId) ? 'owner' : null;
  const member = (inbox.members ?? []).find((m) => same(m.userId, viewer.userId));
  return member ? member.role : null;
}

const isAdmin = (viewer: ViewerForAccess) => viewer.role === 'Administrator';

/** Read items, posts and conversations; claim, assign, reply, mark done. */
export const canWorkIn = (inbox: InboxForAccess, viewer: ViewerForAccess) => inboxRole(inbox, viewer) !== null;

/** Rename, add or remove members, change leads, add or remove sources, delete. */
export function canManage(inbox: InboxForAccess, viewer: ViewerForAccess): boolean {
  const role = inboxRole(inbox, viewer);
  if (role === 'owner' || role === 'lead') return true;
  return inbox.kind === 'team' && isAdmin(viewer);
}

/** Only administrators create Team inboxes; anyone may make a Personal one. */
export const canCreate = (kind: 'personal' | 'team', viewer: ViewerForAccess) => kind === 'personal' || isAdmin(viewer);

/**
 * May the viewer add this Team inbox to their Comms? They must be able to see its company (checked by the caller,
 * which passes `seesCompany`), or it must be an org-wide inbox.
 */
export function canJoin(inbox: InboxForAccess & { companyId?: unknown }, viewer: ViewerForAccess, seesCompany: boolean): boolean {
  if (inbox.kind !== 'team' || inboxRole(inbox, viewer)) return false;
  return inbox.companyId == null || seesCompany;
}

/** A Team inbox with members always keeps a lead: the last lead cannot leave or be demoted while others remain. */
export function leavesALead(members: { userId: unknown; role: 'lead' | 'member' }[], change: { userId: string; to: 'lead' | 'member' | 'removed' }): boolean {
  const after = members
    .filter((m) => !(change.to === 'removed' && same(m.userId, change.userId)))
    .map((m) => (same(m.userId, change.userId) && change.to !== 'removed' ? { ...m, role: change.to } : m));
  // Nobody left at all is fine: an administrator can still manage the inbox and people can add it again.
  return after.length === 0 || after.some((m) => m.role === 'lead');
}
