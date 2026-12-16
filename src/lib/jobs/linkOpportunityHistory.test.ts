import { expect, it, vi } from 'vitest';
import { Types } from 'mongoose';
import { listLinkOpportunities } from './linkOpportunities';

const db = vi.hoisted(() => ({ rows: vi.fn(), runs: vi.fn() }));
vi.mock('@/lib/models/LinkOpportunity', () => ({ LinkOpportunity: { find: db.rows } }));
vi.mock('@/lib/models/Job', () => ({ JobRun: { find: db.runs } }));

it('uses original run times for recent and older cards even after submission', async () => {
  const job = new Types.ObjectId(), recent = new Types.ObjectId(), old = new Types.ObjectId(), absent = new Types.ObjectId();
  const rows = [recent, old, old, absent].map(runId => ({
    _id: new Types.ObjectId(), runId, status: 'submitted', submittedAt: new Date(), updatedAt: new Date(),
  }));
  db.rows.mockReturnValue({ sort: () => ({ limit: () => ({ lean: async () => rows }) }) });
  const earlier = new Date('2026-11-24T17:25:00Z'), later = new Date('2026-12-01T20:35:00Z');
  db.runs.mockReturnValue({ select: () => ({ lean: async () => [{ _id: old, startedAt: earlier }] }) });
  const cards = await listLinkOpportunities(job, undefined, [{ _id: recent, startedAt: later }]);
  expect(db.runs).toHaveBeenCalledExactlyOnceWith({ jobId: job, _id: { $in: [String(old), String(absent)] } });
  expect(cards.map(c => c.runStartedAt)).toEqual([later.toISOString(), earlier.toISOString(), earlier.toISOString(), undefined]);
});
