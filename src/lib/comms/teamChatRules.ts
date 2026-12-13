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
  return channel.kind === 'channel' && members.length === 0 ? true : members.includes(userId);
}

export function unreadSince(channel: { reads?: { userId: unknown; at: Date }[]; lastMessageAt?: Date | null }, userId: string) {
  const read = channel.reads?.find(r => String(r.userId) === userId)?.at;
  return Boolean(channel.lastMessageAt && (!read || channel.lastMessageAt > read));
}
