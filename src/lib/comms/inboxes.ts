import { sealSecret } from '@/lib/security/secretBox';
import { createSession } from './bluesky/client';
import 'server-only';
import { Types } from 'mongoose';
import { CommsConversation, CommsInbox, CommsMessage, CommsPost, CommsReadState, CommsSource, type CommsInboxDoc, type CommsSourceDoc } from '@/lib/models/Comms';
import { IntegrationConnection } from '@/lib/models/Integration';
import User from '@/lib/models/User';
import { listCompanyProfiles, type CompanyViewer } from '@/lib/companies/companyProfile';
import { canCreate, canJoin, canManage, inboxRole, leavesALead, type InboxRole } from './access';
import { toObjectId } from '@/lib/utils/objectId';
import type { FetchLike } from '@/lib/utils/fetchLike';

/**
 * Social inboxes are shared with the team. Any teammate can create one; people who
 * can see the inbox's company add it to their own Comms. Each connected account is in one inbox only.
 */

export type InboxRow = CommsInboxDoc & { _id: Types.ObjectId };
type SourceRow = CommsSourceDoc & { _id: Types.ObjectId };
export type Result<T = object> = ({ ok: true } & T) | { ok: false; status: 400 | 403 | 404 | 409; error: string };

export interface SourceView {
  id: string;
  channel: string;
  handle: string;
  displayName: string;
  avatar: string;
  companyId: string | null;
  dmAccess: boolean | null;
  lastSyncAt: string | null;
  lastSyncOk: boolean | null;
  lastSyncError: string | null;
  needsReauth: boolean;
  /** Open items from this account, in inboxes the viewer works in. */
  open: number;
}

export interface InboxView {
  id: string;
  kind: 'personal' | 'team';
  name: string;
  companyId: string | null;
  companyName: string | null;
  myRole: InboxRole | null;
  canManage: boolean;
  members: { userId: string; name: string; role: 'lead' | 'member' }[];
  sources: SourceView[];
  open: number;
}

export interface ConnectableAccount { connectionId: string; companyId: string | null; companyName: string | null; label: string; inboxName: string | null; /** The viewer has it in their Comms. */ added: boolean; /** Someone's legacy Personal inbox holds it, so it cannot be added. */ locked: boolean }

const NOT_FOUND = { ok: false as const, status: 404 as const, error: 'Inbox not found.' };
const FORBIDDEN = { ok: false as const, status: 403 as const, error: 'Only the inbox owner, its leads or an administrator can change this.' };

export const accessViewer = (v: CompanyViewer) => ({ userId: v.userId, role: v.role });

export async function loadInbox(viewer: CompanyViewer, inboxId: string): Promise<InboxRow | null> {
  const id = toObjectId(inboxId);
  return id ? CommsInbox.findOne({ _id: id, organizationId: viewer.organizationId }).lean<InboxRow>() : null;
}

/** Inboxes the viewer works in (Personal of theirs, Team they are a member of). */
export async function workingInboxes(viewer: CompanyViewer): Promise<InboxRow[]> {
  const me = new Types.ObjectId(viewer.userId);
  return CommsInbox.find({ organizationId: viewer.organizationId, $or: [{ kind: 'personal', ownerUserId: me }, { kind: 'team', 'members.userId': me }] })
    .sort({ kind: 1, name: 1 })
    .lean<InboxRow[]>();
}

function sourceView(s: SourceRow): Omit<SourceView, 'open'> {
  return {
    id: String(s._id),
    channel: s.channel,
    handle: s.handle ?? '',
    displayName: s.displayName ?? '',
    avatar: s.avatar ?? '',
    companyId: s.companyId ? String(s.companyId) : null,
    dmAccess: s.dmAccess ?? null,
    lastSyncAt: s.lastSyncAt ? new Date(s.lastSyncAt).toISOString() : null,
    lastSyncOk: s.lastSyncOk ?? null,
    lastSyncError: s.lastSyncError ?? null,
    needsReauth: Boolean(s.needsReauth),
  };
}

/** Everything the Comms window needs to show inboxes and set them up. */
/** What lands in someone's Needs You: open items assigned to them, and open direct messages nobody has taken. */
export function needsYouMatch(userId: string): Record<string, unknown> {
  return { status: 'open', $expr: { $gt: ['$lastMessageAt', { $ifNull: [`$needsDismissed.${new Types.ObjectId(userId)}`, new Date(0)] }] }, $or: [{ assigneeUserId: new Types.ObjectId(userId) }, { assigneeUserId: null, kind: 'dm' }] };
}

export async function listInboxes(viewer: CompanyViewer): Promise<{
  inboxes: InboxView[];
  available: { id: string; name: string; companyName: string | null }[];
  administered: InboxView[];
  connectable: ConnectableAccount[];
  canCreateTeam: boolean;
  companies: { id: string; name: string }[];
  me: string;
  /** How many items are in the viewer's Needs You. */
  needsYou: number;
  isAdmin: boolean;
}> {
  const companies = await listCompanyProfiles(viewer);
  const companyName = new Map(companies.map((c) => [c.id, c.name]));
  const isAdmin = viewer.role === 'Administrator';
  const mine = await workingInboxes(viewer);
  const teams = await CommsInbox.find({ organizationId: viewer.organizationId, kind: 'team' }).sort({ name: 1 }).lean<InboxRow[]>();
  const mineIds = new Set(mine.map((i) => String(i._id)));
  const administered = isAdmin ? teams.filter((t) => !mineIds.has(String(t._id))) : [];
  const shown = [...mine, ...administered];

  const ids = shown.map((i) => i._id);
  const working = { organizationId: viewer.organizationId, inboxId: { $in: mine.map((i) => i._id) } };
  const [sources, openCounts, users, needsYou] = await Promise.all([
    CommsSource.find({ organizationId: viewer.organizationId, inboxId: { $in: ids } }).lean<SourceRow[]>(),
    CommsConversation.aggregate<{ _id: { inbox: Types.ObjectId; source: Types.ObjectId }; n: number }>([
      { $match: { ...working, status: 'open' } },
      { $group: { _id: { inbox: '$inboxId', source: '$sourceId' }, n: { $sum: 1 } } },
    ]),
    User.find({ _id: { $in: shown.flatMap((i) => (i.members ?? []).map((m) => m.userId)) } }).select('name email').lean<{ _id: Types.ObjectId; name?: string; email?: string }[]>(),
    mine.length ? CommsConversation.countDocuments({ ...working, ...needsYouMatch(viewer.userId) }) : 0,
  ]);
  const userName = new Map(users.map((u) => [String(u._id), u.name || u.email || 'Someone']));
  const open = new Map<string, number>();
  const sourceOpen = new Map<string, number>();
  for (const c of openCounts) {
    open.set(String(c._id.inbox), (open.get(String(c._id.inbox)) ?? 0) + c.n);
    sourceOpen.set(String(c._id.source), c.n);
  }

  const view = (i: InboxRow): InboxView => {
    const role = inboxRole(i, accessViewer(viewer));
    return {
      id: String(i._id),
      kind: i.kind,
      name: i.name,
      companyId: i.companyId ? String(i.companyId) : null,
      companyName: i.companyId ? companyName.get(String(i.companyId)) ?? null : null,
      myRole: role,
      canManage: canManage(i, accessViewer(viewer)),
      members: (i.members ?? []).map((m) => ({ userId: String(m.userId), name: userName.get(String(m.userId)) ?? 'Someone', role: m.role })),
      sources: sources.filter((s) => String(s.inboxId) === String(i._id)).map((s) => ({ ...sourceView(s), open: role ? sourceOpen.get(String(s._id)) ?? 0 : 0 })),
      open: role ? open.get(String(i._id)) ?? 0 : 0,
    };
  };

  const available = teams
    .filter((t) => canJoin(t, accessViewer(viewer), t.companyId ? companyName.has(String(t.companyId)) : true))
    .map((t) => ({ id: String(t._id), name: t.name, companyName: t.companyId ? companyName.get(String(t.companyId)) ?? null : null }));

  return {
    inboxes: mine.map(view),
    available,
    administered: administered.map(view),
    connectable: await connectableAccounts(viewer, companies),
    canCreateTeam: canCreate('team', accessViewer(viewer)),
    companies: companies.map((c) => ({ id: c.id, name: c.name })),
    me: viewer.userId,
    needsYou,
    isAdmin,
  };
}

/** Connected Bluesky accounts of companies the viewer can access, and which inbox (if any) already has each. */
async function connectableAccounts(viewer: CompanyViewer, companies: { id: string; name: string }[]): Promise<ConnectableAccount[]> {
  const names = new Map(companies.map((c) => [c.id, c.name]));
  const connections = await IntegrationConnection.find({ organizationId: viewer.organizationId, provider: 'bluesky', status: 'connected', companyId: { $in: companies.map((c) => new Types.ObjectId(c.id)) } })
    .select('companyId accountLabel credentialHint')
    .lean<{ _id: Types.ObjectId; companyId?: Types.ObjectId | null; accountLabel?: string; credentialHint?: string }[]>();
  const used = await CommsSource.find({ organizationId: viewer.organizationId, connectionId: { $in: connections.map((c) => c._id) } }).select('connectionId inboxId').lean<{ connectionId: Types.ObjectId; inboxId: Types.ObjectId }[]>();
  const holders = new Map((await CommsInbox.find({ _id: { $in: used.map((u) => u.inboxId) } }).select('name kind ownerUserId members').lean<InboxRow[]>()).map((i) => [String(i._id), i]));
  const holderOf = new Map(used.map((u) => [String(u.connectionId), holders.get(String(u.inboxId))]));
  return connections.map((c) => {
    const companyId = c.companyId ? String(c.companyId) : null;
    const inbox = holderOf.get(String(c._id));
    const foreignPersonal = Boolean(inbox && inbox.kind === 'personal' && String(inbox.ownerUserId) !== viewer.userId);
    return {
      connectionId: String(c._id),
      companyId,
      companyName: companyId ? names.get(companyId) ?? null : null,
      label: c.accountLabel || c.credentialHint || 'Bluesky',
      inboxName: inbox ? (foreignPersonal ? 'someone’s personal inbox' : inbox.name) : null,
      added: Boolean(inbox && inboxRole(inbox, accessViewer(viewer))),
      locked: foreignPersonal,
    };
  });
}

export async function createInbox(viewer: CompanyViewer, input: { kind?: unknown; name?: unknown; companyId?: unknown }): Promise<Result<{ id: string }>> {
  const kind = input.kind === 'team' ? 'team' : input.kind === 'personal' ? 'personal' : null;
  if (!kind) return { ok: false, status: 400, error: 'Choose a Team inbox.' };
  if (!canCreate(kind, accessViewer(viewer))) return { ok: false, status: 403, error: 'Social accounts use Team inboxes. Your email stays private.' };
  const name = typeof input.name === 'string' ? input.name.trim().slice(0, 80) : '';
  if (!name) return { ok: false, status: 400, error: 'Give the inbox a name.' };
  let companyId: Types.ObjectId | null = null;
  if (typeof input.companyId === 'string' && input.companyId) {
    const companies = await listCompanyProfiles(viewer);
    if (!companies.some((c) => c.id === input.companyId)) return { ok: false, status: 400, error: 'That company was not found.' };
    companyId = new Types.ObjectId(input.companyId);
  }
  const me = new Types.ObjectId(viewer.userId);
  const created = await CommsInbox.create({
    organizationId: viewer.organizationId,
    kind,
    name,
    companyId,
    createdByUserId: me,
    members: [{ userId: me, role: 'lead' }],
  });
  return { ok: true, id: String(created._id) };
}

type MemberChange =
  | { action: 'share' }
  | { action: 'join' }
  | { action: 'leave' }
  | { action: 'rename'; name: unknown }
  | { action: 'set_role'; userId: unknown; role: unknown }
  | { action: 'remove_member'; userId: unknown };

export async function changeInbox(viewer: CompanyViewer, inboxId: string, change: MemberChange): Promise<Result> {
  const inbox = await loadInbox(viewer, inboxId);
  if (!inbox) return NOT_FOUND;
  const v = accessViewer(viewer);
  const me = new Types.ObjectId(viewer.userId);
  const members = inbox.members ?? [];

  if (change.action === 'share') {
    if (inbox.kind !== 'personal' || String(inbox.ownerUserId) !== viewer.userId) return FORBIDDEN;
    await CommsInbox.updateOne({ _id: inbox._id, organizationId: viewer.organizationId, kind: 'personal', ownerUserId: me }, { $set: { kind: 'team', members: [{ userId: me, role: 'lead', addedAt: new Date() }] }, $unset: { ownerUserId: 1 } });
    return { ok: true };
  }

  if (change.action === 'join') {
    const companies = inbox.companyId ? await listCompanyProfiles(viewer) : [];
    const sees = !inbox.companyId || companies.some((c) => c.id === String(inbox.companyId));
    if (!canJoin(inbox, v, sees)) return inboxRole(inbox, v) ? { ok: true } : NOT_FOUND;
    // The first person in an empty Team inbox leads it.
    const role = members.length ? 'member' : 'lead';
    await CommsInbox.updateOne({ _id: inbox._id, 'members.userId': { $ne: me } }, { $push: { members: { userId: me, role, addedAt: new Date() } } });
    return { ok: true };
  }

  if (change.action === 'leave') {
    if (inbox.kind !== 'team' || !inboxRole(inbox, v)) return { ok: false, status: 400, error: 'You are not a member of this inbox.' };
    if (!leavesALead(members, { userId: viewer.userId, to: 'removed' })) return { ok: false, status: 409, error: 'Make someone else a lead before you leave.' };
    await CommsInbox.updateOne({ _id: inbox._id }, { $pull: { members: { userId: me } } });
    return { ok: true };
  }

  if (!canManage(inbox, v)) return FORBIDDEN;

  if (change.action === 'rename') {
    const name = typeof change.name === 'string' ? change.name.trim().slice(0, 80) : '';
    if (!name) return { ok: false, status: 400, error: 'Give the inbox a name.' };
    await CommsInbox.updateOne({ _id: inbox._id }, { $set: { name } });
    return { ok: true };
  }

  const userId = typeof change.userId === 'string' ? change.userId : '';
  if (inbox.kind !== 'team' || !members.some((m) => String(m.userId) === userId)) return { ok: false, status: 400, error: 'That person is not a member.' };
  if (change.action === 'set_role') {
    const role = change.role === 'lead' ? 'lead' : change.role === 'member' ? 'member' : null;
    if (!role) return { ok: false, status: 400, error: 'Choose lead or member.' };
    if (!leavesALead(members, { userId, to: role })) return { ok: false, status: 409, error: 'An inbox needs at least one lead.' };
    await CommsInbox.updateOne({ _id: inbox._id, 'members.userId': new Types.ObjectId(userId) }, { $set: { 'members.$.role': role } });
    return { ok: true };
  }
  if (!leavesALead(members, { userId, to: 'removed' })) return { ok: false, status: 409, error: 'Make someone else a lead first.' };
  await CommsInbox.updateOne({ _id: inbox._id }, { $pull: { members: { userId: new Types.ObjectId(userId) } } });
  // Their claims and assignments in this inbox end with their membership.
  await CommsConversation.updateMany({ organizationId: viewer.organizationId, inboxId: inbox._id, assigneeUserId: new Types.ObjectId(userId) }, { $set: { assigneeUserId: null } });
  return { ok: true };
}

/** Delete an inbox and its synced copy. The accounts themselves (and the company integrations) are untouched. */
export async function deleteInbox(viewer: CompanyViewer, inboxId: string): Promise<Result> {
  const inbox = await loadInbox(viewer, inboxId);
  if (!inbox) return NOT_FOUND;
  if (!canManage(inbox, accessViewer(viewer))) return FORBIDDEN;
  const sources = await CommsSource.find({ organizationId: viewer.organizationId, inboxId: inbox._id }).select('_id').lean();
  for (const s of sources) await removeSourceData(viewer.organizationId, s._id);
  await CommsInbox.deleteOne({ _id: inbox._id });
  return { ok: true };
}

async function removeSourceData(organizationId: Types.ObjectId, sourceId: Types.ObjectId) {
  const conversations = await CommsConversation.find({ organizationId, sourceId }).select('_id').lean();
  const ids = conversations.map((c) => c._id);
  await Promise.all([
    CommsMessage.deleteMany({ organizationId, sourceId }),
    CommsReadState.deleteMany({ organizationId, conversationId: { $in: ids } }),
    CommsConversation.deleteMany({ organizationId, sourceId }),
    CommsPost.deleteMany({ organizationId, sourceId }),
  ]);
  await CommsSource.deleteOne({ _id: sourceId, organizationId });
}

/** Put a company's connected Bluesky account into an inbox. It can be in one inbox only. */
export async function addSource(viewer: CompanyViewer, inboxId: string, connectionId: string): Promise<Result<{ id: string }>> {
  const inbox = await loadInbox(viewer, inboxId);
  if (!inbox) return NOT_FOUND;
  if (!canManage(inbox, accessViewer(viewer))) return FORBIDDEN;
  if (inbox.kind !== 'team') return { ok: false, status: 400, error: 'Social accounts belong in a Team inbox.' };
  const cid = toObjectId(connectionId);
  if (!cid) return { ok: false, status: 400, error: 'Choose an account.' };
  const connection = await IntegrationConnection.findOne({ _id: cid, organizationId: viewer.organizationId, provider: 'bluesky' })
    .select('companyId status accountLabel')
    .lean<{ _id: Types.ObjectId; companyId?: Types.ObjectId | null; status: string; accountLabel?: string }>();
  if (!connection) return { ok: false, status: 404, error: 'That account was not found.' };
  if (connection.status !== 'connected') return { ok: false, status: 400, error: 'Reconnect this Bluesky account in the company’s integrations first.' };
  const companies = await listCompanyProfiles(viewer);
  if (connection.companyId && !companies.some((c) => c.id === String(connection.companyId))) return { ok: false, status: 404, error: 'That account was not found.' };
  if (inbox.companyId && String(inbox.companyId) !== String(connection.companyId)) return { ok: false, status: 400, error: 'Choose an account for this inbox’s company.' };
  try {
    const created = await CommsSource.create({
      organizationId: viewer.organizationId,
      inboxId: inbox._id,
      channel: 'bluesky',
      connectionId: connection._id,
      companyId: connection.companyId ?? null,
      handle: connection.accountLabel ?? '',
      addedByUserId: new Types.ObjectId(viewer.userId),
    });
    return { ok: true, id: String(created._id) };
  } catch (error) {
    if ((error as { code?: number }).code === 11000) return { ok: false, status: 409, error: 'This account is already in an inbox. Remove it there first.' };
    throw error;
  }
}

export async function removeSource(viewer: CompanyViewer, inboxId: string, sourceId: string): Promise<Result> {
  const inbox = await loadInbox(viewer, inboxId);
  if (!inbox) return NOT_FOUND;
  if (!canManage(inbox, accessViewer(viewer))) return FORBIDDEN;
  const sid = toObjectId(sourceId);
  const source = sid ? await CommsSource.findOne({ _id: sid, organizationId: viewer.organizationId, inboxId: inbox._id }).select('_id').lean() : null;
  if (!source) return { ok: false, status: 404, error: 'Account not found in this inbox.' };
  await removeSourceData(viewer.organizationId, source._id);
  return { ok: true };
}

/** Authenticate a directly connected account; never expose its credentials to the company integration catalog. */
export async function connectBlueskySource(viewer: CompanyViewer, inboxId: string, input: { handle?: unknown; appPassword?: unknown }, fetcher: FetchLike = fetch): Promise<Result<{ id: string }>> {
  const inbox = await loadInbox(viewer, inboxId);
  if (!inbox) return NOT_FOUND;
  if (!canManage(inbox, accessViewer(viewer))) return FORBIDDEN;
  if (inbox.kind !== 'team') return { ok: false, status: 400, error: 'Social accounts belong in a Team inbox.' };
  const handle = typeof input.handle === 'string' ? input.handle.trim().replace(/^@/, '') : '';
  const password = typeof input.appPassword === 'string' ? input.appPassword.trim() : '';
  if (!/^[a-z0-9][a-z0-9.-]{1,250}\.[a-z]{2,}$/i.test(handle) || !password || password.length > 300 || /[:\s]/.test(password)) {
    return { ok: false, status: 400, error: 'Enter your Bluesky handle and app password.' };
  }
  const credential = `${handle}:${password}`;
  let session;
  try { session = await createSession(credential, fetcher); }
  catch { return { ok: false, status: 400, error: 'Bluesky could not verify this account. Check the handle and app password, then try again.' }; }
  const existing = await CommsSource.findOne({ organizationId: viewer.organizationId, inboxId: inbox._id, channel: 'bluesky', accountId: session.did }).select('_id').lean();
  const id = existing?._id ?? new Types.ObjectId();
  await CommsSource.updateOne({ _id: id, organizationId: viewer.organizationId, inboxId: inbox._id }, {
    $set: { credentialSealed: sealSecret(`comms-source:${id}`, credential), handle: session.handle, accountId: session.did, needsReauth: false },
    $setOnInsert: { connectionId: id, channel: 'bluesky', companyId: inbox.companyId ?? null, addedByUserId: new Types.ObjectId(viewer.userId) },
    $unset: { lastSyncError: 1 },
  }, { upsert: true, runValidators: true });
  const { forgetSession } = await import('./bluesky/sync');
  forgetSession(id);
  return { ok: true, id: String(id) };
}

/**
 * Add a company's social account to your Comms, or take it out. Anyone who works on the account's company may do this.
 * Each account lives in one shared inbox (made the first time anyone adds it); adding joins it, removing leaves it.
 */
export async function setAccountInComms(viewer: CompanyViewer, connectionId: string, add: boolean): Promise<Result<{ sourceId?: string }>> {
  const cid = toObjectId(connectionId);
  if (!cid) return { ok: false, status: 400, error: 'Choose an account.' };
  const connection = await IntegrationConnection.findOne({ _id: cid, organizationId: viewer.organizationId, provider: 'bluesky' }).select('companyId accountLabel credentialHint status').lean<{ _id: Types.ObjectId; companyId?: Types.ObjectId | null; accountLabel?: string; credentialHint?: string; status?: string }>();
  const companies = await listCompanyProfiles(viewer);
  if (!connection?.companyId || !companies.some((c) => c.id === String(connection.companyId))) return { ok: false, status: 404, error: 'That account was not found.' };
  const me = new Types.ObjectId(viewer.userId);
  const existing = await CommsSource.findOne({ organizationId: viewer.organizationId, connectionId: cid }).select('_id inboxId').lean<{ _id: Types.ObjectId; inboxId: Types.ObjectId }>();
  const holder = existing ? await CommsInbox.findOne({ _id: existing.inboxId, organizationId: viewer.organizationId }).lean<InboxRow>() : null;

  if (!add) {
    if (holder?.kind === 'team') await CommsInbox.updateOne({ _id: holder._id }, { $pull: { members: { userId: me } } });
    return { ok: true };
  }
  if (holder) {
    if (holder.kind === 'personal') return String(holder.ownerUserId) === viewer.userId ? { ok: true, sourceId: String(existing!._id) } : { ok: false, status: 409, error: 'This account is in someone’s personal inbox.' };
    await CommsInbox.updateOne({ _id: holder._id, 'members.userId': { $ne: me } }, { $push: { members: { userId: me, role: 'member', addedAt: new Date() } } });
    return { ok: true, sourceId: String(existing!._id) };
  }
  if (connection.status !== 'connected') return { ok: false, status: 400, error: 'Reconnect this Bluesky account in the company’s integrations first.' };
  const inbox = await CommsInbox.create({
    organizationId: viewer.organizationId,
    kind: 'team',
    name: (connection.accountLabel || connection.credentialHint || 'Bluesky').slice(0, 80),
    companyId: connection.companyId,
    members: [{ userId: me, role: 'lead' }],
    createdByUserId: me,
  });
  const added = await addSource(viewer, String(inbox._id), connectionId);
  if (added.ok) return { ok: true, sourceId: added.id };
  await CommsInbox.deleteOne({ _id: inbox._id });
  // Someone added it at the same moment: join theirs instead.
  if (added.status === 409) return setAccountInComms(viewer, connectionId, true);
  return added;
}
