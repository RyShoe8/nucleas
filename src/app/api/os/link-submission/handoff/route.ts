import { browserWorkerCall } from '@/lib/ai/tools/browserClient';
import { after, NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireCompanyViewer } from '@/lib/companies/osRouteContext';
import { getCompanyProfile, isCompanyManager } from '@/lib/companies/companyProfile';
import { LinkOpportunity } from '@/lib/models/LinkOpportunity';
import { Job } from '@/lib/models/Job';
import { interactWithRetainedBrowser } from '@/lib/work/retainedBrowser';
import { humanInputSchema } from '@/lib/submissions/humanInput';
import { executeLinkSubmission } from '@/lib/jobs/linkSubmissionService';
import { enforceRateLimit, rateLimitKey } from '@/lib/security/rateLimit';

export const maxDuration = 800;
const schema = z.object({ opportunityId: z.string().regex(/^[a-f0-9]{24}$/i), action: z.enum(['frame','input','stream','resume','close','observe','take_control']), correction: z.string().trim().max(360).optional(), input: humanInputSchema.optional() }).strict();
export async function POST(request: NextRequest) {
    const limited = enforceRateLimit({ key: rateLimitKey(request, 'submission-handoff'), limit: 120, windowMs: 60_000 });
    if (limited) return limited;
    const viewer = await requireCompanyViewer(request);
    if (viewer instanceof NextResponse) return viewer;
    if (!isCompanyManager(viewer)) return NextResponse.json({ error: 'Only company managers can control submissions.' }, { status: 403 });
    const body = schema.safeParse(await request.json().catch(() => null));
    if (!body.success) return NextResponse.json({ error: 'Invalid handoff request.' }, { status: 400 });
    const row = await LinkOpportunity.findOne({ _id: body.data.opportunityId, organizationId: viewer.organizationId, dismissedAt: { $exists: false } }).lean();
    if (!row || !await getCompanyProfile(viewer, String(row.companyId))) return NextResponse.json({ error: 'Submission not found.' }, { status: 404 });
    const handoff = row.submission?.receipt?.handoff;
    if (!['recommended','approved','saved'].includes(row.status) && body.data.action !== 'close') return NextResponse.json({ error:'This opportunity is no longer actionable.' }, { status:409 });
    if (!await Job.exists({ _id: row.jobId, organizationId: viewer.organizationId, status: { $nin: ['archived','rejected'] } })) return NextResponse.json({ error: 'This work is no longer active.' }, { status: 409 });
    if (body.data.action === 'observe' || body.data.action === 'take_control') {
        const id = row.submission?.observerSession;
        // Tell a watching page when the attempt is over (e.g. it stopped at a CAPTCHA), so it can switch to the takeover view.
        if (row.submission?.state !== 'submitting') return NextResponse.json({ready:false, finished:row.submission?.state !== 'queued', state:row.submission?.state ?? null}, {headers:{'Cache-Control':'private, no-store'}});
        if (!id) return NextResponse.json({ready:false}, {headers:{'Cache-Control':'private, no-store'}});
        try {
            const result = await browserWorkerCall('/submissions/listing', {mode:body.data.action === 'observe' ? 'observe_submission' : 'request_control', sessionId:id}, {timeoutMs:10000});
            return NextResponse.json(result, {headers:{'Cache-Control':'private, no-store'}});
        } catch { return NextResponse.json({error:'The browser preview is unavailable.'}, {status:503}); }
    }
    if (!handoff || !['manual','needs_human','uncertain'].includes(row.submission?.state ?? '') || new Date(handoff.expiresAt).getTime() <= Date.now()) return NextResponse.json({ error: 'The retained browser expired or has already resumed. Check the latest receipt before retrying.' }, { status: 409 });
    const session = { kind: 'form' as const, sessionId: handoff.sessionId, revision: handoff.revision };
    const filter = { _id: row._id, organizationId: viewer.organizationId, 'submission.state': row.submission!.state, 'submission.receipt.handoff.revision': handoff.revision, 'submission.receipt.handoff.sessionId': handoff.sessionId };
    try {
        if (body.data.action === 'resume') {
            const claimed = await LinkOpportunity.updateOne(filter, { $set: { status: 'approved', 'submission.automatic': false, 'submission.state': 'queued', 'submission.requestedAt': new Date(), 'submission.requestedBy': viewer.userId, 'submission.message': 'Resuming the retained page; no new submission is being started.' }, $push: { history: { at: new Date(), status: row.status, userId: viewer.userId, note: 'Requested continuation of the retained browser.', submission: row.submission } } });
            if (!claimed.modifiedCount) return NextResponse.json({ error: 'Another person already continued this session.' }, { status: 409 });
            after(() => executeLinkSubmission(String(row._id),body.data.correction));
            return NextResponse.json({ ok: true });
        }
        if (body.data.action === 'close') {
            await interactWithRetainedBrowser(session, { action: 'close' });
            await LinkOpportunity.updateOne(filter, { $unset: { 'submission.receipt.handoff': '' }, $set: { 'submission.receipt.stop.browserSession': 'closed', 'submission.message': 'Retained browser closed. Check the destination before another attempt.' } });
            return NextResponse.json({ ok: true });
        }
        if (body.data.action === 'stream') {
            // A single-use ticket for the worker's live view; asking again also keeps the browser alive while in use.
            const live = await browserWorkerCall<{ ticket: string; expiresAt: string }>('/submissions/listing', { mode: 'human_stream', sessionId: handoff.sessionId, revision: handoff.revision }, { timeoutMs: 15000 });
            const base = new URL(process.env.NUCLEAS_BROWSER_WORKER_URL!.replace(/\/+$/, ''));
            base.protocol = 'wss:'; base.pathname = `${base.pathname.replace(/\/+$/, '')}/human/stream`; base.search = new URLSearchParams({ ticket: live.ticket }).toString();
            await LinkOpportunity.updateOne(filter, { $set: { 'submission.receipt.handoff.expiresAt': live.expiresAt } });
            return NextResponse.json({ url: base.href, expiresAt: live.expiresAt }, { headers: { 'Cache-Control': 'no-store' } });
        }
        const frame = await interactWithRetainedBrowser(session, body.data.action === 'input' ? { action: 'input', input: body.data.input } : { action: 'frame' });
        return NextResponse.json(frame, { headers: { 'Cache-Control': 'no-store' } });
    } catch { return NextResponse.json({ error: 'The retained browser is unavailable. It may have expired or the worker restarted. No fresh submission was started.' }, { status: 409 }); }
}
