import 'server-only';
import { Types } from 'mongoose';
import { LinkProspect } from '@/lib/models/LinkProspect';
import { CHALLENGE_SKIP_MS, directoryDomain, directoryScore, directoryWaitUntil, retireReason, EMPTY_DIRECTORY_STATS, type DirectoryStats } from './directoryScore';

type Scope = { organizationId: Types.ObjectId; companyId: Types.ObjectId };
export type DirectoryOutcome = 'attempt' | 'human' | 'submitted' | 'approved' | 'declined' | 'failed';
const FIELD: Record<DirectoryOutcome, keyof DirectoryStats> = { attempt: 'attempts', human: 'humanNeeded', submitted: 'submitted', approved: 'approved', declined: 'declined', failed: 'failed' };

/** Count an outcome for this company's directory, then rescore it and retire it if it is not worth the effort.
 * A challenge also pauses the bot on that host for 30 days across the organization. Never throws: tracking must not undo a submission.
 * Returns the reason when the directory is now retired. */
export async function recordDirectoryOutcome(scope: Scope, url: string, outcome: DirectoryOutcome, relevance?: unknown): Promise<string | null> {
    const domain = directoryDomain(url);
    if (!domain) return null;
    try {
        const now = new Date();
        const fit = typeof relevance === 'number' ? relevance : typeof relevance === 'string' && relevance.trim() && Number.isFinite(Number(relevance)) ? Number(relevance) : undefined;
        const row = await LinkProspect.findOneAndUpdate({ ...scope, domain }, {
            $inc: { [`stats.${FIELD[outcome]}`]: 1 },
            $set: { ...(outcome === 'attempt' ? { lastAttemptAt: now } : {}), ...(fit !== undefined ? { relevance: fit } : {}) },
            $setOnInsert: { name: domain, url, sources: [] },
        }, { upsert: true, new: true }).lean();
        if (!row) return null;
        const stats = { ...EMPTY_DIRECTORY_STATS, ...(row.stats ?? {}) } as DirectoryStats;
        const reason = row.status === 'retired' ? null : retireReason(stats, row.relevance);
        await LinkProspect.updateOne({ _id: row._id }, { $set: { score: directoryScore(stats, row.relevance), ...(reason ? { status: 'retired', retiredAt: now, reason } : {}) } });
        if (outcome === 'human') await LinkProspect.updateMany({ organizationId: scope.organizationId, domain }, { $set: { challengedAt: now, skipUntil: new Date(now.getTime() + CHALLENGE_SKIP_MS) } });
        return reason ?? (row.status === 'retired' ? row.reason ?? 'Not worth the effort.' : null);
    } catch (error) {
        console.error('directory tracking failed', { domain, outcome, error: error instanceof Error ? error.message : 'unknown' });
        return null;
    }
}

/** Why the bot should not try this directory right now (retired, 30-day challenge skip, or per-domain pacing). */
export async function directoryHold(scope: Scope, url: string, now = new Date()): Promise<{ until: Date | null; reason: string } | null> {
    const domain = directoryDomain(url);
    if (!domain) return null;
    const rows = await LinkProspect.find({ organizationId: scope.organizationId, domain }).select('companyId status reason lastAttemptAt skipUntil').lean();
    const own = rows.find(row => String(row.companyId) === String(scope.companyId));
    if (own?.status === 'retired') return { until: null, reason: `Directory retired: ${own.reason ?? 'not worth the effort.'}` };
    const waits = rows.map(row => directoryWaitUntil(row, now)).filter((date): date is Date => !!date);
    if (!waits.length) return null;
    const until = new Date(Math.max(...waits.map(date => date.getTime())));
    const challenged = rows.some(row => row.skipUntil && row.skipUntil.getTime() > now.getTime());
    return { until, reason: challenged ? `This directory showed a CAPTCHA recently, so the bot skips it until ${until.toISOString().slice(0, 10)}. You can still finish it yourself.` : 'Pacing: another submission to this directory ran recently.' };
}
