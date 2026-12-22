import 'server-only';
import {getCompanyProfile,listCompanyProfiles} from '@/lib/companies/companyProfile';
import { Types } from 'mongoose';
import { TeamChannel, TeamMessage } from '@/lib/models/TeamChat';
import User from '@/lib/models/User';
import type { CompanyViewer } from '@/lib/companies/companyProfile';
import { signalChange } from '@/lib/redis/changes';
import { teammateNames } from '@/lib/companies/teammates';
import { canSee, channelName, roomRoles, dmKeyFor, messageText, unreadSince } from './teamChatRules';

type Fail = { ok: false; status: 400 | 403 | 404 | 409; error: string };
export type ChannelRow = { _id: Types.ObjectId; kind: 'channel' | 'dm' | 'room'; name: string; dmKey?: string | null; topic: string; memberUserIds: Types.ObjectId[]; reads: { userId: Types.ObjectId; at: Date }[]; lastMessageAt?: Date | null; createdByUserId: Types.ObjectId; teammateRole?: string; teammateRoles?: string[]; companyId?: Types.ObjectId; endedAt?: Date | null; outcome?: string; agenda?: string; virtualIds?:string[]; invitedIds?: Types.ObjectId[]; planText?:string; planStatus?:'draft'|'approved'|'rejected';planRevision?:number;planSuggestion?:string;lastInsight?:Date; createdAt?: Date };
export interface TeamRoomView { teammateRole: string | null; teammateName: string | null; teammates: { role: string; name: string }[]; companyId: string | null; endedAt: string | null; outcome: string | null; canDelete: boolean }
export interface TeamChannelView { id: string; kind: 'channel' | 'dm' | 'room'; name: string; topic: string; unread: boolean; lastMessageAt: string | null; withUserId?: string; room?: TeamRoomView }
export interface TeamPerson { id: string; name: string }
export interface TeamMessageView { id: string; authorUserId: string; authorName: string; text: string; at: string; mine: boolean; teammateRole?: string; voice?: boolean }

/** Rooms that ended more than a week ago drop off the list; their outcome stays in the room. */
const ROOM_LIST_DAYS = 7;

const org = (v: CompanyViewer) => v.organizationId;
export async function people(viewer: CompanyViewer): Promise<TeamPerson[]> {
  const rows = await User.find({ organizationId: String(org(viewer)) }).select('name email').limit(500).lean<{ _id: Types.ObjectId; name?: string; email?: string }[]>();
  return rows.map(u => ({ id: String(u._id), name: u.name || u.email?.split('@')[0] || 'Teammate' }));
}

/** Channels and direct messages this person can see, plus the people they can message. Creates #general on first use. */
export async function listTeamChat(viewer: CompanyViewer): Promise<{ channels: TeamChannelView[]; people: TeamPerson[]; me: string }> {
  await TeamChannel.updateOne({ organizationId: org(viewer), kind: 'channel', name: 'general' },
    { $setOnInsert: { topic: 'Everyone in the organization', memberUserIds: [], createdByUserId: new Types.ObjectId(viewer.userId) } }, { upsert: true }).catch(() => undefined);
  const me = new Types.ObjectId(viewer.userId);
  const recent = new Date(Date.now() - ROOM_LIST_DAYS * 86_400_000);
  const [rows, names] = await Promise.all([
    TeamChannel.find({ organizationId: org(viewer), $and: [
      { $or: [{ kind: { $in: ['channel', 'room'] }, memberUserIds: { $size: 0 } }, { memberUserIds: me }] },
      { $or: [{ kind: { $ne: 'room' } }, { endedAt: { $exists: false } }, { endedAt: null }, { endedAt: { $gte: recent } }, {planStatus:{$exists:true}}] },
      // Desk chats live on each teammate's desk, not in the room list.
      { dmKey: { $not: /^desk:/ } },
    ] }).sort({ kind: 1, name: 1 }).limit(300).lean<ChannelRow[]>(),
    teammateNames(org(viewer)).catch(() => ({} as Record<string, string>)),
  ]);
  const allowed=rows.some(c=>c.companyId&&c.kind==='room')?new Set((await listCompanyProfiles(viewer)).map(p=>String(p.id))):null;
  const channels = rows.filter(c=>!c.companyId||c.kind!=='room'||allowed?.has(String(c.companyId))).map(c => ({
    id: String(c._id), kind: c.kind, name: c.name, topic: c.topic, unread: unreadSince(c, viewer.userId), lastMessageAt: c.lastMessageAt ? c.lastMessageAt.toISOString() : null,
    ...(c.kind === 'dm' ? { withUserId: c.memberUserIds.map(String).find(id => id !== viewer.userId) ?? viewer.userId } : {}),
    ...(c.kind === 'room' ? { room: roomView(c, names, viewer) } : {}),
  }));
  return { channels, people: await people(viewer), me: viewer.userId };
}

export async function createTeamChannel(viewer: CompanyViewer, body: { name?: unknown; topic?: unknown }): Promise<{ ok: true; id: string } | Fail> {
  const name = channelName(body.name);
  if (!name) return { ok: false, status: 400, error: 'Give the channel a name of at least two letters.' };
  if (await TeamChannel.exists({ organizationId: org(viewer), kind: 'channel', name })) return { ok: false, status: 409, error: `#${name} already exists.` };
  const topic = typeof body.topic === 'string' ? body.topic.trim().slice(0, 200) : '';
  const row = await TeamChannel.create({ organizationId: org(viewer), kind: 'channel', name, topic, memberUserIds: [], createdByUserId: viewer.userId });
  await signalChange(String(org(viewer)));
  return { ok: true, id: String(row._id) };
}

/** The one conversation between this person and another person in the organization. */
export async function openDirectMessage(viewer: CompanyViewer, body: { userId?: unknown }): Promise<{ ok: true; id: string } | Fail> {
  const other = typeof body.userId === 'string' && Types.ObjectId.isValid(body.userId) ? body.userId : null;
  if (!other) return { ok: false, status: 400, error: 'Choose someone to message.' };
  if (!(await User.exists({ _id: other, organizationId: String(org(viewer)) }))) return { ok: false, status: 404, error: 'That person is not in your organization.' };
  const dmKey = dmKeyFor(viewer.userId, other);
  const row = await TeamChannel.findOneAndUpdate({ organizationId: org(viewer), dmKey },
    { $setOnInsert: { kind: 'dm', memberUserIds: [...new Set([viewer.userId, other])].map(id => new Types.ObjectId(id)), createdByUserId: viewer.userId } },
    { upsert: true, new: true }).lean<{ _id: Types.ObjectId }>();
  return { ok: true, id: String(row!._id) };
}

/** The host can delete their meeting; administrators can delete any meeting they can see. */
export const canDeleteRoom = (viewer: CompanyViewer, c: Pick<ChannelRow, 'createdByUserId'>) => String(c.createdByUserId) === viewer.userId || viewer.role === 'Administrator';

export function roomView(c: ChannelRow, names: Record<string, string>, viewer: CompanyViewer): TeamRoomView {
  const teammates = roomRoles(c).map(role => ({ role, name: names[role] ?? 'Teammate' }));
  return { teammateRole: teammates[0]?.role ?? null, teammateName: teammates[0]?.name ?? null, teammates, companyId: c.companyId ? String(c.companyId) : null, endedAt: c.endedAt ? c.endedAt.toISOString() : null, outcome: c.outcome ?? null, canDelete: canDeleteRoom(viewer, c) };
}

export async function visible(viewer: CompanyViewer, channelId: string) {
  if (!Types.ObjectId.isValid(channelId)) return null;
  const c = await TeamChannel.findOne({ _id: channelId, organizationId: org(viewer) }).lean<ChannelRow>();
  if(!c||!canSee(c,viewer.userId))return null;
  if(c.kind==='room'&&c.companyId&&!await getCompanyProfile(viewer,String(c.companyId)))return null;
  return c;
}

/** The latest messages (oldest first), and marks the channel read for this person. */
export async function listTeamMessages(viewer: CompanyViewer, channelId: string, before?: string): Promise<{ ok: true; messages: TeamMessageView[]; more: boolean } | Fail> {
  const c = await visible(viewer, channelId);
  if (!c) return { ok: false, status: 404, error: 'This conversation is not available.' };
  const cutoff = before && !Number.isNaN(Date.parse(before)) ? { createdAt: { $lt: new Date(before) } } : {};
  const rows = await TeamMessage.find({ channelId: c._id, ...cutoff }).sort({ createdAt: -1 }).limit(51).lean<{ _id: Types.ObjectId; authorUserId: Types.ObjectId; text: string; createdAt: Date; teammateRole?: string; speakerName?:string;responseState?:string; voice?: boolean }[]>();
  const mates = c.kind === 'room' ? await teammateNames(org(viewer)).catch(() => ({} as Record<string, string>)) : {};
  const page = rows.slice(0, 50).reverse();
  const names = new Map((await User.find({ _id: { $in: [...new Set(page.map(m => String(m.authorUserId)))] } }).select('name email').lean<{ _id: Types.ObjectId; name?: string; email?: string }[]>())
    .map(u => [String(u._id), u.name || u.email?.split('@')[0] || 'Teammate']));
  if (!before) {
    const now = new Date();
    const updated = await TeamChannel.updateOne({ _id: c._id, 'reads.userId': new Types.ObjectId(viewer.userId) }, { $set: { 'reads.$.at': now } });
    if (!updated.matchedCount) await TeamChannel.updateOne({ _id: c._id }, { $push: { reads: { userId: new Types.ObjectId(viewer.userId), at: now } } });
  }
  return { ok: true, more: rows.length > 50, messages: page.map(m => m.teammateRole
    ? { id: String(m._id), authorUserId: String(m.authorUserId), authorName: m.speakerName ?? (mates as Record<string, string>)[m.teammateRole] ?? 'Teammate', text: m.text, at: m.createdAt.toISOString(), mine: false, teammateRole: m.teammateRole }
    : { id: String(m._id), authorUserId: String(m.authorUserId), authorName: names.get(String(m.authorUserId)) ?? 'Teammate', text: m.text, at: m.createdAt.toISOString(), mine: String(m.authorUserId) === viewer.userId, responseState:m.responseState, ...(m.voice ? { voice: true } : {}) }) };
}

export async function postTeamMessage(viewer: CompanyViewer, channelId: string, body: { text?: unknown; voice?: unknown }): Promise<{ ok: true; id: string; route?:boolean } | Fail> {
  const text = messageText(body.text);
  if (!text) return { ok: false, status: 400, error: 'Write a message of up to 4,000 characters.' };
  const c = await visible(viewer, channelId);
  if (!c) return { ok: false, status: 404, error: 'This conversation is not available.' };
  if (c.kind === 'room' && c.endedAt) return { ok: false, status: 409, error: 'This room has ended. Start a new room to keep talking.' };
  const route=c.kind==='room'&&!c.dmKey&&Boolean(roomRoles(c).length||c.virtualIds?.length);
  const row = await TeamMessage.create({ organizationId: org(viewer), channelId: c._id, authorUserId: viewer.userId, text,...(route?{responseState:'queued'}:{}), ...(c.kind === 'room' && body.voice === true ? { voice: true } : {}) });
  await TeamChannel.updateOne({ _id: c._id }, { $set: { lastMessageAt: row.createdAt } });
  await signalChange(String(org(viewer)));
  return { ok: true, id: String(row._id),route };
}
