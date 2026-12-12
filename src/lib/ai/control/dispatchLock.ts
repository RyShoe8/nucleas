import 'server-only';
import type { ClientSession, Types } from 'mongoose';
import { GatewayError } from '@nucleas/ai-core/gateway';
import { ROGLY_CONCURRENCY } from './resourceLimits';
import { DISPATCH_USAGE_ID } from '@/lib/ai/control/dispatchLimits';
import { AiDispatchLock, AiDispatchWaiter, AiRun } from '@/lib/models/AiControl';

const LIVE_RUN_STATUSES = new Set(['queued', 'running']);

export const DISPATCH_SLOT_IDS = Array.from({ length: ROGLY_CONCURRENCY }, (_, i) => i ? `${DISPATCH_USAGE_ID}:${i}` : DISPATCH_USAGE_ID);
async function availableSlot(now: Date, session?: ClientSession) {
  for (const id of DISPATCH_SLOT_IDS) {
    const lock = await AiDispatchLock.findById(id).session(session ?? null);
    if (!lock || lock.expiresAt <= now) return { id, lock };
    if (!lock.runId) continue;
    const run = await AiRun.findById(lock.runId).select('status').session(session ?? null).lean();
    if (!run || !LIVE_RUN_STATUSES.has(String(run.status))) return { id, lock };
  }
  throw new GatewayError('unavailable', { kind: 'dispatch_lock_held' });
}
export async function assertDispatchLockClaimable(now: Date, session?: ClientSession): Promise<void> {
  await availableSlot(now, session);
}
async function claimSlot(input: { token: string; expiresAt: Date; company?: string; runId?: Types.ObjectId; session?: ClientSession }): Promise<void> {
  for (let attempt = 0; attempt < ROGLY_CONCURRENCY; attempt++) {
    const { id, lock } = await availableSlot(new Date(), input.session);
    try {
      const result = await AiDispatchLock.updateOne(
        { _id: id, ...(lock ? { token: lock.token, expiresAt: lock.expiresAt } : { token: { $exists: false } }) },
        { $set: { company: input.company ?? '', token: input.token, expiresAt: input.expiresAt, ...(input.runId ? { runId: input.runId } : {}) }, ...(!input.runId ? { $unset: { runId: '' } } : {}) },
        { upsert: !lock, session: input.session });
      if (result.matchedCount || result.upsertedCount) return;
    } catch (error) {
      if (!error || typeof error !== 'object' || !('code' in error) || error.code !== 11000) throw error;
      if (input.session) throw new GatewayError('unavailable', { kind: 'dispatch_lock_held' });
    }
  }
  throw new GatewayError('unavailable', { kind: 'dispatch_lock_held' });
}
export async function claimDispatchLock(input: { token: string; expiresAt: Date; company?: string; runId: Types.ObjectId; session?: ClientSession }): Promise<void> {
  await claimSlot(input);
}

export async function renewDispatchLock(input: {
  token: string;
  expiresAt: Date;
}): Promise<boolean> {
  const res = await AiDispatchLock.updateOne(
    { _id: { $in: DISPATCH_SLOT_IDS }, token: input.token },
    { $set: { expiresAt: input.expiresAt } }
  );
  return res.matchedCount > 0;
}

export async function releaseDispatchLock(token: string): Promise<void> {
  await AiDispatchLock.deleteOne({ _id: { $in: DISPATCH_SLOT_IDS }, token }).catch(() => undefined);
}

/**
 * On abort, shorten the lock expiry to a grace period rather than deleting immediately,
 * ensuring any in-flight remote generation drains before a new dispatch starts.
 * Returns an unsubscribe that removes the listener (e.g. after normal finish).
 */
export function watchAbortReleaseDispatchLock(
  signal: AbortSignal | undefined,
  token: string,
  graceMs = 5000
): () => void {
  if (!signal) return () => undefined;

  const onAbort = () => {
    void AiDispatchLock.updateOne(
      { _id: { $in: DISPATCH_SLOT_IDS }, token },
      { $set: { expiresAt: new Date(Date.now() + graceMs) } }
    ).catch(() => undefined);
  };

  if (signal.aborted) {
    onAbort();
    return () => undefined;
  }

  signal.addEventListener('abort', onAbort, { once: true });
  return () => signal.removeEventListener('abort', onAbort);
}

/**
 * Waits (up to maxWaitMs) until the shared lock can be claimed, instead of failing straight away
 * when another run is using the shared local model. Throws unavailable after the wait.
 */
export async function waitForDispatchLock(options: { maxWaitMs?: number; pollMs?: number; signal?: AbortSignal } = {}): Promise<void> {
  const deadline = Date.now() + (options.maxWaitMs ?? 90_000);
  for (;;) {
    try {
      await assertDispatchLockClaimable(new Date());
      return;
    } catch (error) {
      if (!(error instanceof GatewayError) || Date.now() + (options.pollMs ?? 2000) > deadline) throw error;
    }
    if (options.signal?.aborted) throw new GatewayError('cancelled');
    await new Promise((resolve) => setTimeout(resolve, options.pollMs ?? 2000));
  }
}

/**
 * Runs an admission when the shared model is free, waiting its turn. Another run can take the lock in the moment after a
 * wait ends, so being beaten to it means waiting again until the time runs out. onWaiting is called once.
 */
export async function whenDispatchFree<T>(admit: () => Promise<T>, options: { maxWaitMs?: number; pollMs?: number; signal?: AbortSignal; onWaiting?: () => void } = {}): Promise<T> {
  const deadline = Date.now() + (options.maxWaitMs ?? 90_000);
  let told = false;
  for (;;) {
    try {
      if (await freeModelBusy() && !told) { told = true; options.onWaiting?.(); }
      await waitForDispatchLock({ maxWaitMs: Math.max(0, deadline - Date.now()), pollMs: options.pollMs, signal: options.signal });
      return await admit();
    } catch (error) {
      const beaten = error instanceof GatewayError && error.details?.kind === 'dispatch_lock_held';
      if (!beaten || Date.now() >= deadline) throw error;
    }
  }
}

type Waiter = { _id: unknown; company: string; interactive?: boolean | null; queuedAt: Date };

/** Old tickets eventually outrank new interactive traffic. Among peers, favor companies using fewer slots. */
export function nextRoglyWaiter(waiters: Waiter[], holders: { company?: string | null }[], now: number) {
  const share = new Map<string, number>();
  for (const h of holders) if (h.company) share.set(h.company, (share.get(h.company) ?? 0) + 1);
  const rank = (w: Waiter) => now - w.queuedAt.getTime() >= 30_000 ? 0 : w.interactive ? 1 : 2;
  return [...waiters].sort((a, b) => rank(a) - rank(b) ||
    (rank(a) === 0 ? 0 : (share.get(a.company) ?? 0) - (share.get(b.company) ?? 0)) ||
    a.queuedAt.getTime() - b.queuedAt.getTime() || String(a._id).localeCompare(String(b._id)))[0];
}

/** The ticket covers admission only. The acquired slot still belongs to the caller until release. */
export async function scheduleRogly<T>(admit: () => Promise<T>, options: {
  company: string; interactive: boolean; signal?: AbortSignal; maxWaitMs?: number; onWaiting?: () => void;
}) {
  const start = Date.now();
  const deadline = start + (options.maxWaitMs ?? 90_000);
  // A terminated process must yield the queue quickly, even on a five-minute call deadline.
  const ticketLeaseMs = 15_000;
  let refreshAt = start + ticketLeaseMs / 3;
  const ticket = await AiDispatchWaiter.create({ company: options.company, interactive: options.interactive,
    queuedAt: new Date(start), expiresAt: new Date(start + ticketLeaseMs) });
  let notified = false;
  try {
    for (;;) {
      if (options.signal?.aborted) throw new GatewayError('cancelled');
      const now = new Date();
      if (now.getTime() >= refreshAt) {
        const updated = await AiDispatchWaiter.updateOne({ _id: ticket._id }, { $set: { expiresAt: new Date(now.getTime() + ticketLeaseMs) } });
        if (!updated.matchedCount) throw new GatewayError('unavailable', { kind: 'dispatch_lock_held' });
        refreshAt = now.getTime() + ticketLeaseMs / 3;
      }
      const waiters = await AiDispatchWaiter.find({ expiresAt: { $gt: now } }).select('company interactive queuedAt').lean();
      const holders = waiters.length > 1 ? await AiDispatchLock.find({ _id: { $in: DISPATCH_SLOT_IDS }, expiresAt: { $gt: now } }).select('company').lean() : [];
      const first = nextRoglyWaiter(waiters, holders, now.getTime());
      if (String(first?._id) === String(ticket._id)) {
        try { return await admit(); } catch (error) {
          if (!(error instanceof GatewayError && error.details?.kind === 'dispatch_lock_held')) throw error;
        }
      }
      if (Date.now() >= deadline) throw new GatewayError('unavailable', { kind: 'dispatch_lock_held' });
      if (!notified) { notified = true; options.onWaiting?.(); }
      await new Promise(resolve => setTimeout(resolve, Math.min(500, Math.max(1, deadline - Date.now()))));
    }
  } finally {
    await AiDispatchWaiter.deleteOne({ _id: ticket._id }).catch(() => undefined);
  }
}

/**
 * Holds the shared lock for work that is not an AiRun (model checks). A lock without a run id is
 * respected until it expires, so chats wait their turn; release it as soon as the work is done.
 */
export async function holdDispatchLock(token: string, ms: number, company?: string): Promise<void> {
  await claimSlot({ token, company, expiresAt: new Date(Date.now() + ms) });
}

/** True when the shared free model is busy with other work right now (someone holds the lock). */
export async function freeModelBusy(now = new Date()): Promise<boolean> {
  try {
    await assertDispatchLockClaimable(now);
    return false;
  } catch (error) {
    if (error instanceof GatewayError) return true;
    throw error;
  }
}
