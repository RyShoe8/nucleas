/** Pure rules for team chat, shared by the server and tests. */
export const dmKeyFor = (a: string, b: string) => [a, b].sort().join(':');

/** Channel names read like "#launch-plan": lowercase words joined by dashes. */
export function channelName(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const name = raw.trim().toLowerCase().replace(/^#/, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
  return name.length >= 2 ? name : null;
}

export function messageText(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const text = raw.replace(/\r\n/g, '\n').trim();
  return text && text.length <= 4000 ? text : null;
}

/** Who can see a channel: everyone for an open channel, its members otherwise. */
export function canSee(channel: { kind: string; memberUserIds?: unknown[] }, userId: string) {
  const members = (channel.memberUserIds ?? []).map(String);
  return channel.kind !== 'dm' && members.length === 0 ? true : members.includes(userId);
}

export function roomTopic(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const topic = raw.replace(/\s+/g, ' ').trim().slice(0, 60);
  return topic.length >= 2 ? topic : null;
}

/** Every AI teammate in a room, first one first. Older rooms stored only one. */
export function roomRoles(room: { teammateRole?: string | null; teammateRoles?: string[] | null }): string[] {
  return [...new Set([...(room.teammateRoles ?? []), ...(room.teammateRole ? [room.teammateRole] : [])])];
}

/** The teammates someone picked for a new room: a list, a comma list or one role, deduplicated. Null when any pick is not allowed. */
export function pickRoomRoles(raw: unknown, allowed: (role: string) => boolean): string[] | null {
  const list = Array.isArray(raw) ? raw : typeof raw === 'string' ? raw.split(',') : raw === undefined || raw === null ? [] : null;
  if (!list) return null;
  const roles = [...new Set(list.map(r => typeof r === 'string' ? r.trim() : r).filter(r => r !== ''))];
  return roles.every(r => typeof r === 'string' && allowed(r)) ? roles as string[] : null;
}

/** The room so far, as the teammate reads it: newest last, cut from the front to fit. */
export function roomTranscript(lines: { who: string; text: string; voice?: boolean }[], maxChars = 8000): string {
  const out: string[] = [];
  let size = 0;
  for (const line of [...lines].reverse()) {
    const row = `${line.who}${line.voice ? ' (spoken)' : ''}: ${line.text}`;
    if (size + row.length > maxChars) break;
    out.unshift(row); size += row.length + 1;
  }
  return out.join('\n');
}

export const ROOM_OUTCOME_REQUEST = 'The meeting is ending. Write its outcome from the conversation only, in markdown with three short sections: "Decided", "Next steps" (each with who does it), and "Open questions". Write "None" under a section with nothing. Do not invent anything that was not said.';

/** LiveKit room names are per organization and room, so two organizations never share audio. */
export const voiceRoomName = (organizationId: string, roomId: string) => `nucleas-${organizationId}-${roomId}`;

export function unreadSince(channel: { reads?: { userId: unknown; at: Date }[]; lastMessageAt?: Date | null }, userId: string) {
  const read = channel.reads?.find(r => String(r.userId) === userId)?.at;
  return Boolean(channel.lastMessageAt && (!read || channel.lastMessageAt > read));
}
