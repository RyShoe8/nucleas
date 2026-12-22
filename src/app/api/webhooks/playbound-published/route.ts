import { timingSafeEqual } from 'node:crypto';
import { after } from 'next/server';
import connectDB from '@/lib/db/mongodb';
import { Job } from '@/lib/models/Job';
import { claimDueJobRuns, executeJobRun } from '@/lib/jobs/jobs';
import { signature } from '@/lib/connectors/transport';

export const maxDuration = 800;

// This signal only wakes approved watchers. Game identity and facts come from the signed catalog.
export async function POST(request: Request) {
  const secret = process.env.NUCLEAS_ROUNDUP_SECRET?.trim();
  const timestamp = request.headers.get('x-nucleas-timestamp') ?? '';
  const provided = request.headers.get('x-nucleas-signature') ?? '';
  if (!secret || !/^\d{10}$/.test(timestamp) || Math.abs(Date.now() / 1000 - Number(timestamp)) > 300 || !/^[a-f0-9]{64}$/.test(provided)) return new Response(null, { status: 401 });
  const expected = signature(secret, timestamp, 'POST', request.url, '');
  if (!timingSafeEqual(Buffer.from(expected), Buffer.from(provided))) return new Response(null, { status: 401 });
  await connectDB();
  const now = new Date();
  const filter = { status: { $in: ['active', 'ready'] }, 'publishing.source.publishedGames': true };
  const jobs = await Job.find(filter).select('_id').lean();
  await Job.updateMany({ ...filter, _id: { $in: jobs.map(job => job._id) } }, { $min: { nextRunAt: now } });
  after(async () => {
    for (const job of jobs) {
      for (const run of await claimDueJobRuns(new Date(), 1, job._id)) await executeJobRun(run);
    }
  });
  return new Response(null, { status: 202 });
}
