/**
 * The send guard: one conversation gets one answer, whoever writes it.
 *
 * A reply is sent against the conversation `version` its writer was looking at. If a message arrived or someone
 * else replied since, or someone else is mid-reply (claim), the send stops and the writer sees why; they can confirm
 * to send anyway (`force`). A send lock, held for the seconds the platform call takes, stops two sends at once even
 * when both confirmed. Pure, so every case is tested; the caller makes the same check atomically in the database.
 */

export const CLAIM_MS = 10 * 60_000;
export const SEND_LOCK_MS = 60_000;

export interface GuardConversation {
  version: number;
  claim?: { userId?: unknown; until?: Date | null } | null;
  sendLock?: { key?: string | null; until?: Date | null } | null;
}

export interface GuardInput {
  userId: string;
  version: number;
  force?: boolean;
}

export type GuardDecision =
  | { ok: true }
  | { ok: false; reason: 'changed' | 'claimed' | 'sending'; message: string; claimedBy?: string };

const active = (until: Date | null | undefined, now: Date) => Boolean(until && new Date(until).getTime() > now.getTime());

export function guardDecision(conversation: GuardConversation, input: GuardInput, now = new Date()): GuardDecision {
  // A send in flight always wins, even over force: that is the case that would post twice.
  if (active(conversation.sendLock?.until, now)) {
    return { ok: false, reason: 'sending', message: 'Another reply to this conversation is being sent right now.' };
  }
  if (input.force) return { ok: true };
  if (conversation.version !== input.version) {
    return { ok: false, reason: 'changed', message: 'Something new arrived in this conversation, or someone replied, since you opened it. Review it before sending.' };
  }
  const claimer = conversation.claim?.userId != null ? String(conversation.claim.userId) : null;
  if (claimer && claimer !== input.userId && active(conversation.claim?.until, now)) {
    return { ok: false, reason: 'claimed', message: 'Someone else is replying to this right now.', claimedBy: claimer };
  }
  return { ok: true };
}

/** Whose claim is live, if anyone's. */
export function liveClaim(conversation: GuardConversation, now = new Date()): string | null {
  const claimer = conversation.claim?.userId != null ? String(conversation.claim.userId) : null;
  return claimer && active(conversation.claim?.until, now) ? claimer : null;
}

/** A client-made idempotency key: short, URL-safe, unguessable enough to never collide by accident. */
export function validIdempotencyKey(key: unknown): key is string {
  return typeof key === 'string' && /^[A-Za-z0-9_-]{16,100}$/.test(key);
}
