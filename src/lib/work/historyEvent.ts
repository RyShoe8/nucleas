import { Types } from 'mongoose';

/** One line of a job's or build's history: who did what, or nobody when Nucleas did it itself. */
export function historyEvent(viewer: { userId: string } | null, action: string, note?: string) {
  return { at: new Date(), userId: viewer ? new Types.ObjectId(viewer.userId) : undefined, action, ...(note ? { note: note.slice(0, 500) } : {}) };
}
