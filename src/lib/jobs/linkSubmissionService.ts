import 'server-only';
import {brandMediaSources} from '@/lib/brandAssets/brandAssets';
import {findListingImages} from './listingScreenshot';
import { insideWorkWindow } from './schedule';
import { jobScheduleSchema } from './schema';
import { Types } from 'mongoose';
import { randomUUID } from 'node:crypto';
import { BrowserWorkerError } from '@/lib/ai/tools/browserClient';
import { isSafePublicHttpsUrl } from '@/lib/ai/tools/ssrf';
import { getCompanyProfile, loadCompanyViewer, isCompanyManager, type CompanyViewer } from '@/lib/companies/companyProfile';
import { Job, JobRun } from '@/lib/models/Job';
import { LinkOpportunity } from '@/lib/models/LinkOpportunity';
import { publicSubmissionSchema, type PublicSubmissionResult } from '@/lib/submissions/publicForm';
import { linkSubmissionPacket } from './linkSubmission';
import { settleLinkRunReview } from './linkOpportunities';
import {executionRoute} from '../operator/routing';
import { linkSubmissionSupport } from './linkSubmissionSupport';
import { guidedFormSubmission, listingInputDigest } from '@/lib/submissions/formPlanner';
import { FORM_TIMING } from '@/lib/submissions/timing';
import { withWorkBudget } from '@/lib/work/budgets';
import { validateSubmissionContact } from '@/lib/submissions/inboxes';
import { submissionContactSchema } from '@/lib/submissions/contact';
import { directoryHold, recordDirectoryOutcome } from './directoryTracking';
import { isChallengeStop } from './directoryScore';
import { sha256Hex } from '@/lib/security/sha256';
import { isBrowserWorkerConfigured } from '@/lib/ai/tools/browserWorker';

/** Extra questions (logo, social profiles, about) come from the company record, never invented. Prepared fields win. */
export function withCompanyFacts(fields: { label: string; value: string }[], company: { description?: string; logo?: string; socialLinks?: { network: string; url: string }[] }): { label: string; value: string }[] {
    const out = [...fields];
    const add = (label: string, value: string | undefined) => {
        if (!value || out.length >= 40 || out.some(field => field.label.toLowerCase() === label.toLowerCase())) return;
        out.push({ label, value: value.slice(0, 10000) });
    };
    add('Company description', company.description);
    if (company.logo && isSafePublicHttpsUrl(company.logo)) {
        const placeholder = out.find(field => field.label.trim().toLowerCase() === 'logo' && !isSafePublicHttpsUrl(field.value));
        if (placeholder) out[out.indexOf(placeholder)] = {label:'Logo',value:company.logo};
        else add('Logo', company.logo);
    }
    const names: Record<string, string> = { twitter: 'Twitter / X', x: 'Twitter / X', facebook: 'Facebook', linkedin: 'LinkedIn', instagram: 'Instagram', youtube: 'YouTube', tiktok: 'TikTok', github: 'GitHub', reddit: 'Reddit', bluesky: 'Bluesky', pinterest: 'Pinterest', discord: 'Discord' };
    for (const link of company.socialLinks ?? []) if (isSafePublicHttpsUrl(link.url)) add(names[link.network.toLowerCase()] ?? link.network, link.url);
    return out;
}

type Result = { ok: true; opportunityId: string } | { ok: false; status: 400 | 403 | 404 | 409; error: string };

/** A manager's check unlocks one opportunity without queuing it or discarding the earlier receipt. */
export async function allowLinkSubmissionRetry(viewer: CompanyViewer, jobId: string, opportunityId: string, input: { checked?: unknown; expectedUpdatedAt?: unknown }): Promise<Result> {
    if (!isCompanyManager(viewer)) return { ok: false, status: 403, error: 'Only managers and administrators can allow another submission attempt.' };
    if (!Types.ObjectId.isValid(jobId) || !Types.ObjectId.isValid(opportunityId)) return { ok: false, status: 404, error: 'Opportunity not found.' };
    if (input.checked !== true || typeof input.expectedUpdatedAt !== 'string' || !Number.isFinite(Date.parse(input.expectedUpdatedAt))) return { ok: false, status: 400, error: 'Confirm that you checked the destination and want to allow another attempt.' };
    const row = await LinkOpportunity.findOne({ _id: opportunityId, jobId, organizationId: viewer.organizationId, dismissedAt: { $exists: false } }).lean();
    if (!row || !await getCompanyProfile(viewer, String(row.companyId))) return { ok: false, status: 404, error: 'Opportunity not found.' };
    const job = await Job.exists({ _id: row.jobId, organizationId: viewer.organizationId, companyId: row.companyId, 'design.skill': 'link_building', status: { $nin: ['archived', 'rejected'] } });
    if (!job) return { ok: false, status: 409, error: 'This responsibility is no longer available.' };
    if (row.submission?.state !== 'uncertain' || !['recommended', 'saved', 'approved', 'rejected', 'submission_rejected'].includes(row.status) || row.values?.listing_cost === 'paid') return { ok: false, status: 409, error: 'Only an unconfirmed listing eligible for automatic submission can be reopened.' };
    if (row.submission.receipt?.handoff && new Date(row.submission.receipt.handoff.expiresAt).getTime() > Date.now()) return { ok: false, status: 409, error: 'Continue or close the retained browser before allowing a new attempt.' };
    const changed = await LinkOpportunity.updateOne({ _id: row._id, organizationId: viewer.organizationId, jobId: row.jobId, status: row.status, updatedAt: new Date(input.expectedUpdatedAt), 'submission.state': 'uncertain' }, {
        $set: { submission: { state: 'manual', key: row.submission.key, automatic: false, contact: row.submission.contact, message: 'Another attempt is allowed following your check. Choose Submit when ready; no new submission has been sent.' } },
        $push: { history: { at: new Date(), status: row.status, userId: new Types.ObjectId(viewer.userId), note: 'Checked the destination and allowed another attempt. Previous submission preserved; nothing was queued or sent.', submission: row.submission } },
    });
    return changed.modifiedCount ? { ok: true, opportunityId } : { ok: false, status: 409, error: 'The opportunity changed after you viewed it. Refresh and check the latest attempt before allowing a retry.' };
}

export async function requestLinkSubmission(viewer: CompanyViewer, jobId: string, opportunityId: string, fallback?:{version:Date;email:string}): Promise<Result> {
    if (!isCompanyManager(viewer)) return { ok: false, status: 403, error: 'Only managers and administrators can submit listings.' };
    if (!Types.ObjectId.isValid(jobId) || !Types.ObjectId.isValid(opportunityId)) return { ok: false, status: 404, error: 'Opportunity not found.' };
    const job = await Job.findOne({ _id: jobId, organizationId: viewer.organizationId }).lean();
    if (!job || !await getCompanyProfile(viewer, String(job.companyId))) return { ok: false, status: 404, error: 'Job not found.' };
    if ((job.design as { skill?: string })?.skill !== 'link_building' || ['archived', 'rejected'].includes(job.status)) return { ok: false, status: 409, error: 'This responsibility cannot submit listings.' };
    const support = await linkSubmissionSupport();
    if (!support.available) return { ok: false, status: 409, error: support.message };
    return queueSubmission(jobId, opportunityId, false, viewer.userId, fallback);
}

async function queueSubmission(jobId: string, opportunityId: string, automatic: boolean, userId?: string,fallback?:{version:Date;email:string}): Promise<Result> {
    const row = await LinkOpportunity.findOne({ _id: opportunityId, jobId, dismissedAt: { $exists: false } }).lean();
    if (!row) return { ok: false, status: 404, error: 'Opportunity not found.' };
    if(fallback&&row.updatedAt.getTime()!==fallback.version.getTime())return {ok:false,status:409,error:'The entry changed. Review it again.'};
    const eligible = automatic ? ['approved'] : ['recommended', 'saved', 'approved', 'rejected', 'submission_rejected'];
    if (!eligible.includes(row.status)) return { ok: false, status: 409, error: 'This opportunity cannot be submitted in its current state.' };
    if (row.submission?.receipt?.handoff && new Date(row.submission.receipt.handoff.expiresAt).getTime() > Date.now()) return { ok: false, status: 409, error: 'Continue the retained browser instead of starting another submission.' };
    if (row.submission && (automatic || !['manual', 'needs_human'].includes(row.submission.state))) return { ok: false, status: 409, error: 'A submission is already queued, sent, or awaiting confirmation. Check its receipt before taking another action.' };
    const hold = automatic ? await directoryHold({ organizationId: row.organizationId, companyId: row.companyId }, row.opportunityUrl) : null;
    if (hold && !hold.until) {
        // Retired: leave the automatic pool so it does not take a queue slot every pass.
        await LinkOpportunity.updateOne({ _id: row._id, updatedAt: row.updatedAt }, { $set: { submission: { state: 'manual', movedOn: true, message: hold.reason, requestedAt: new Date(), finishedAt: new Date() } } });
        return { ok: false, status: 409, error: hold.reason };
    }
    const job = await Job.findOne({_id:jobId,organizationId:row.organizationId,companyId:row.companyId}).select('submissionContact').lean();
    if(fallback&&job?.submissionContact?.email!==fallback.email)return {ok:false,status:409,error:'Submission contact changed. Review it again.'};
    const identity=await validateSubmissionContact(row.organizationId,row.companyId,job?.submissionContact);
    if(!identity.ok) {
        if(automatic) await LinkOpportunity.updateOne({_id:row._id,updatedAt:row.updatedAt},{$set:{submission:{state:'manual',message:identity.error,requestedAt:new Date(),finishedAt:new Date()}}});
        return {ok:false,status:409,error:identity.error};
    }
    const page = linkSubmissionPacket('', { opportunityUrl: row.opportunityUrl, targetUrl: row.targetUrl ?? null, values: row.values, sources: row.sources }).page;
    if (!page) return { ok: false, status: 400, error: 'No verified submission destination is available.' };
    const destination = new URL(page);
    const key = sha256Hex(`${destination.origin}${destination.pathname.replace(/\/+$/, '')}`);
    try {
        const changed = await LinkOpportunity.updateOne({ _id: row._id, status: row.status, updatedAt: row.updatedAt, 'submission.state': { $in: [null, 'manual', 'needs_human'] } }, {
            $set: { status: 'approved', submission: { state: 'queued', attemptId: randomUUID(), key, automatic, contact:identity.contact, requestedAt: new Date(), message: hold?.reason ?? 'Waiting to inspect the destination form.', ...(hold?.until ? { notBefore: hold.until } : {}), ...(userId ? { requestedBy: new Types.ObjectId(userId) } : {}) } },
            $push: { history: { at: new Date(), status: 'approved', note: automatic ? 'Queued under automatic submission policy.' : 'Submission authorized and requested by a manager.', ...(userId ? { userId: new Types.ObjectId(userId) } : {}) } },
        });
        if (changed.modifiedCount && userId) await settleLinkRunReview(row.organizationId, row.jobId, row.runId, userId);
        return changed.modifiedCount ? { ok: true, opportunityId } : { ok: false, status: 409, error: 'The opportunity changed. Refresh before submitting.' };
    } catch (error) {
        if ((error as { code?: number }).code === 11000) {
            const message = 'Another job has already queued or sent this company listing to the same destination.';
            if (automatic) await LinkOpportunity.updateOne({ _id: row._id, updatedAt: row.updatedAt }, { $set: { submission: { state: 'manual', message, requestedAt: new Date(), finishedAt: new Date() } } });
            return { ok: false, status: 409, error: message };
        }
        throw error;
    }
}

/** Claims exactly once. A lost response is uncertain, never permission to send again. */
export async function executeLinkSubmission(opportunityId: string, correction?:string): Promise<void> {
    const row = await LinkOpportunity.findOneAndUpdate({ _id: opportunityId, 'submission.state': 'queued', $or:[{'submission.notBefore':{$exists:false}},{'submission.notBefore':{$lte:new Date()}}] }, {
        $unset: { 'submission.observerSession': '' },
        $set: { 'submission.state': 'submitting', 'submission.writeState':'preparing', 'submission.executor':'worker', 'submission.startedAt': new Date(), 'submission.message': 'Inspecting the form and preparing the verified fields.' },
    }, { new: true }).lean();
    if (!row) return;
    const claim = { _id: row._id, 'submission.state':'submitting', 'submission.attemptId':row.submission?.attemptId??{$exists:false}, 'submission.startedAt':row.submission?.startedAt };
    const continuing=!!row.submission?.receipt?.handoff;
    let dispatched = false;
    // Set only when the worker reached the form and says where it stopped, so an outage of ours never counts against a directory.
    let stoppedByForm = false;
    let receipt: PublicSubmissionResult = { status: 'manual', url: row.opportunityUrl, message: 'Use the prepared submission package.' };
    try {
        const job = await Job.findOne({ _id: row.jobId, organizationId: row.organizationId, companyId: row.companyId }).lean();
        const run = await JobRun.findOne({ _id: row.runId, jobId: row.jobId }).lean();
        const schedule = jobScheduleSchema.safeParse(job?.design?.schedule);
        if (row.submission?.automatic && schedule.success && !insideWorkWindow(schedule.data,new Date())) {
            await LinkOpportunity.updateOne({_id:row._id,'submission.state':'submitting','submission.attemptId':row.submission.attemptId},{$set:{'submission.state':'queued','submission.message':'Waiting for the allowed working hours.'},$unset:{'submission.startedAt':''}});
            return;
        }
        const scope = { organizationId: row.organizationId, companyId: row.companyId };
        // A person's Continue on a retained browser is never held back; the bot's own attempts are paced per directory.
        const hold = row.submission?.automatic && !row.submission?.receipt?.handoff ? await directoryHold(scope, row.opportunityUrl) : null;
        if (hold) {
            await LinkOpportunity.updateOne({_id:row._id,'submission.state':'submitting','submission.attemptId':row.submission?.attemptId},hold.until
                ? {$set:{'submission.state':'queued','submission.message':hold.reason,'submission.notBefore':hold.until},$unset:{'submission.startedAt':''}}
                : {$set:{'submission.state':'manual','submission.movedOn':true,'submission.message':hold.reason,'submission.finishedAt':new Date()},$unset:{'submission.startedAt':'','submission.key':''}});
            return;
        }
        if (!job || !run || !['approved', 'submission_rejected'].includes(row.status) || ['archived', 'rejected'].includes(job.status)) throw Error('The responsibility or opportunity is no longer eligible to submit.');
        if (row.submission?.automatic && (job.linkBuilding?.submission !== 'automatic' || !job.linkBuilding.enabledAt || run.startedAt < job.linkBuilding.enabledAt || !['active', 'ready'].includes(job.status) || run.dryRun || run.status !== 'completed' || run.review?.verdict !== 'pass' || (Array.isArray(run.issues) && run.issues.length > 0))) throw Error('Automatic submission is no longer enabled or this run still needs review.');
        const values = row.values as Record<string, unknown>;
        const identity=await validateSubmissionContact(row.organizationId,row.companyId,row.submission?.contact);
        if(!identity.ok) throw Error(identity.error);
        if (values.listing_cost === 'paid') throw Error('This is a paid listing. Review the price and complete payment on the destination site yourself.');
        if (!isBrowserWorkerConfigured()) throw Error('The browser submission worker is unavailable. Use the prepared package.');
        const support = await linkSubmissionSupport();
        if (executionRoute({kind:'scheduled',remote:support.available})!=='worker') throw Error(support.message);
        const packet = linkSubmissionPacket('', { opportunityUrl: row.opportunityUrl, targetUrl: row.targetUrl ?? null, values, sources: row.sources },identity.contact.email);
        if (!packet.page || !row.targetUrl || !isSafePublicHttpsUrl(packet.page) || !isSafePublicHttpsUrl(row.targetUrl)) throw Error('A public submission page and company target URL are required.');
        // Use the canonical company, never an inferred business identity from the destination page.
        const actor = await loadCompanyViewer(String(row.submission?.requestedBy ?? job.createdByUserId));
        if (!actor || String(actor.organizationId) !== String(row.organizationId) || !isCompanyManager(actor)) throw Error('Submission permission has changed. A current company manager must approve this action.');
        const company = await getCompanyProfile(actor, String(row.companyId));
        if (!company) throw Error('The company is no longer available.');
        const targetHost = new URL(row.targetUrl).hostname.toLowerCase();
        const ownsTarget = company.websites.some(site => { try { const host = new URL(site.includes('://') ? site : `https://${site}`).hostname.toLowerCase().replace(/^www\./, ''); return targetHost === host || targetHost.endsWith(`.${host}`); } catch { return false; } });
        if (!ownsTarget) throw Error('The target link does not belong to one of this company’s verified websites.');
        const handoff:PublicSubmissionResult['handoff']=row.submission?.receipt?.handoff;
        // A retained browser must keep the exact approved inputs, even when the repository changes.
        const fields = withCompanyFacts(packet.fields.filter(field => field.value), company);
        const input = publicSubmissionSchema.parse({ url: packet.page, targetUrl: row.targetUrl, companyName: company.name, contactEmail:identity.contact.email, description: packet.description,
            fields, ...(job.linkBuilding?.review === 'before_submit' ? { reviewBeforeSubmit: true } : {}) });
        let listingLogo = handoff?.listingLogo;
        let screenshots = handoff?.repositoryScreenshot ? [handoff.repositoryScreenshot, ...(handoff.extraScreenshots ?? [])] : [];
        const existing = input.fields.filter(field => /screen[ _-]?shot/i.test(field.label) && isSafePublicHttpsUrl(field.value)).map(field=>field.value);
        if (!handoff || (handoff.repositoryScreenshot === undefined && !existing.length && listingInputDigest({...input,accountAccess:true}) !== handoff.inputDigest)) {
            const brand = !handoff ? await brandMediaSources(new Types.ObjectId(String(row.organizationId)), String(row.companyId)).catch(()=>null) : null;
            const logo = [brand?.logoUrl, company.logo, brand?.iconUrl].find(url=>url && isSafePublicHttpsUrl(url));
            const images = await findListingImages(String(row.organizationId),String(row.companyId),row.targetUrl,!logo && !handoff).catch(()=>null);
            if (!handoff) listingLogo = logo || images?.logo || null;
            screenshots = (images?.screenshots ?? []).filter(url=>!existing.includes(url)).slice(0,handoff ? 1 : Math.max(0,3-existing.length));
        }
        if (listingLogo) {
            const field = input.fields.find(f=>f.label.toLowerCase()==='logo');
            if (field) field.value=listingLogo;
            else if(input.fields.length<40) input.fields.push({label:'Logo',value:listingLogo});
        }
        for(const [index,value] of screenshots.entries()) {
            if(input.fields.length<40)input.fields.push({label:index ? 'Platform screenshot '+(index+1) : 'Platform screenshot', value});
        }
        if (!row.submission?.receipt?.handoff) await recordDirectoryOutcome({ organizationId: row.organizationId, companyId: row.companyId }, row.opportunityUrl, 'attempt', values.relevance_score);
        const returned = await withWorkBudget(String(job._id), 'listing submission', async () => {
            // Persist a conservative write fence before releasing the browser. A
            // previous or expired executor cannot act on a replacement claim.
            const intent=await LinkOpportunity.updateOne({...claim,'submission.writeState':'preparing'},{$set:{
                'submission.writeState':'possible','submission.dispatchAt':new Date(),
                'submission.inputDigest':listingInputDigest({...input,accountAccess:true})
            }});
            if(!intent.matchedCount)throw Error('Submission ownership changed before browser dispatch.');
            dispatched = true;
            return guidedFormSubmission(input, {
            beforeAction:async(revision,action)=>{
                const stillOwned=await LinkOpportunity.updateOne({...claim,'submission.writeState':'possible'},{$set:{
                    'submission.lastAction':action,'submission.revision':revision
                }});
                if(!stillOwned.matchedCount)throw Error('This browser attempt is no longer current.');
            },
            organizationId: String(row.organizationId), userId: String(row.submission?.requestedBy ?? job.createdByUserId),
            companyId: String(row.companyId), submissionContact: identity.contact,
            ...(row.submission?.receipt?.handoff ? { resume: row.submission.receipt.handoff, correction } : {}),
            projectId: job.projectId ? String(job.projectId) : undefined, level: job.level ?? undefined,
            onSession: async id => {
                await LinkOpportunity.updateOne(claim, { $set: { 'submission.observerSession': id } });
            },
            onAttempt: async step => { await JobRun.updateOne({ _id: run._id, jobId: job._id }, {
                $push: { modelPath: step }, $inc: { costMicros: step.costMicros ?? 0 }, ...(step.costMicros === null && !step.free ? { $set: { costUnknown: true } } : {}),
            }); },
        }); });
        if (!['submitted', 'manual', 'uncertain'].includes(returned.status) || typeof returned.message !== 'string' || returned.status === 'submitted' && (typeof returned.confirmation!=='string'||!returned.confirmation.trim()||!!returned.handoff)) throw Error('The worker did not return a valid confirmation.');
        stoppedByForm = Boolean(returned.stop);
        receipt = {...returned,submissionContact:identity.contact};
        if(receipt.handoff)receipt.handoff={...receipt.handoff,repositoryScreenshot:screenshots[0]??null,extraScreenshots:screenshots.slice(1),listingLogo};
    } catch (error) {
        const refused = error instanceof BrowserWorkerError && [400, 401, 403, 404, 405, 413, 422].includes(error.status);
        const uncertain = continuing || (dispatched && !refused);
        receipt = { status: uncertain ? 'uncertain' : 'manual', url: row.opportunityUrl, message: uncertain ? 'The worker response was interrupted. Check the destination before resubmitting; no automatic retry will occur.' : refused && error.status === 404 ? 'Automatic submission needs a worker update. Nothing was sent. Use the prepared fields below to submit manually.' : error instanceof Error ? error.message.slice(0, 1000) : 'This opportunity needs manual submission.' };
    }
    const savedContact = submissionContactSchema.safeParse(row.submission?.contact);
    if (savedContact.success) receipt.submissionContact = savedContact.data;
    const submitted = receipt.status === 'submitted';
    // A CAPTCHA or bot wall parks this directory for a person; the queue moves on to the others.
    const needsHuman = receipt.status === 'manual' && isChallengeStop(receipt);
    const state = needsHuman ? 'needs_human' : receipt.status;
    if (needsHuman) receipt.message = `Needs you: the directory showed a CAPTCHA or bot check. ${receipt.handoff ? 'Take control of the retained browser to complete the check' : 'Open the destination to complete the check'}. The bot will skip this directory for 30 days. ${receipt.message}`.slice(0, 1000);
    const now = new Date();
    const persisted=await LinkOpportunity.updateOne(claim, {
        $set: { 'submission.state': state, 'submission.writeState':submitted?'confirmed':receipt.status==='uncertain'||receipt.handoff?'possible':'unsent', 'submission.message': receipt.message.slice(0, 1000), 'submission.receipt': receipt, 'submission.finishedAt': now, ...(receipt.status==='uncertain'&&!receipt.handoff?{nextVerificationAt:now}:{}), ...(submitted ? { status: 'submitted', submittedAt: now } : {}) },
        $unset: { 'submission.observerSession': '', ...(receipt.status === 'manual' && !receipt.handoff ? { 'submission.key': '' } : {}) },
        $push: { history: { at: now, status: submitted ? 'submitted' : row.status, note: receipt.message.slice(0, 1000) } },
    });
    if(!persisted.matchedCount)return;
    const scope = { organizationId: row.organizationId, companyId: row.companyId };
    if (needsHuman) await recordDirectoryOutcome(scope, row.opportunityUrl, 'human');
    if (submitted) await recordDirectoryOutcome(scope, row.opportunityUrl, 'submitted');
    // A form the bot could not finish, with no open browser for a person to carry on in, counts against the directory.
    if (stoppedByForm && state === 'manual' && !receipt.handoff) {
        const retired = await recordDirectoryOutcome(scope, row.opportunityUrl, 'failed');
        if (retired) await LinkOpportunity.updateOne({ _id: row._id, 'submission.state': 'manual', 'submission.finishedAt': now }, { $set: { 'submission.movedOn': true, 'submission.message': `${retired} ${receipt.message}`.slice(0, 1000) } });
    }
}

/** Cron safety net: future clean runs only. Turning auto on never publishes an old backlog. */
export async function processLinkSubmissions(limit = 2): Promise<number> {
    limit = Math.min(2, Math.max(0, Math.floor(limit)));
    const stale={ 'submission.state': 'submitting', 'submission.startedAt': { $lt: new Date(Date.now() - FORM_TIMING.staleSubmissionMs) } };
    // Only a fresh attempt that never acquired its dispatch fence is safe to
    // retry. Legacy rows and continuations may already have affected the site.
    await LinkOpportunity.updateMany({...stale,'submission.writeState':'preparing','submission.receipt.handoff':{$exists:false}},{
        $set:{'submission.state':'manual','submission.writeState':'unsent','submission.finishedAt':new Date(),'submission.message':'Preparation stopped before opening the browser. Nothing was sent. You can try again.'},
        $unset:{'submission.key':''}
    });
    await LinkOpportunity.updateMany(stale, {
        $set: { 'submission.state': 'uncertain','submission.writeState':'possible',nextVerificationAt:new Date(), 'submission.message': 'The submission worker stopped reporting. Check the destination before retrying.', 'submission.finishedAt': new Date() },
    });
    if (!limit) return 0;
    const jobs = await Job.find({ 'design.skill': 'link_building', 'linkBuilding.submission': 'automatic', status: { $in: ['ready', 'active'] } }).select('_id linkBuilding organizationId companyId').limit(100).lean();
    let queued = 0;
    for (const job of jobs) {
        if (queued >= limit) break;
        if (!job.linkBuilding?.enabledAt) continue;
        const runs = await JobRun.find({ jobId: job._id, dryRun: false, status: 'completed', 'review.verdict': 'pass', issues: { $size: 0 }, startedAt: { $gte: job.linkBuilding.enabledAt } }).select('_id').sort({ startedAt: -1 }).limit(20).lean();
        const rows = await LinkOpportunity.find({ jobId: job._id, organizationId: job.organizationId, companyId: job.companyId, runId: { $in: runs.map(run => run._id) }, status: 'approved', 'submission.state': { $exists: false } }).select('_id').limit(limit - queued).lean();
        for (const row of rows) { if ((await queueSubmission(String(job._id), String(row._id), true)).ok) queued++; }
    }
    // Paced rows wait their turn without blocking the rest of the queue.
    const pending = await LinkOpportunity.find({ 'submission.state': 'queued', $or: [{ 'submission.notBefore': { $exists: false } }, { 'submission.notBefore': { $lte: new Date() } }] }).sort({ 'submission.requestedAt': 1 }).select('_id').limit(limit).lean();
    // Keep time for the cron's other work, and await both sessions even if one encounters a DB error.
    const outcomes = await Promise.allSettled(pending.map(row => executeLinkSubmission(String(row._id))));
    const failed = outcomes.find(outcome => outcome.status === 'rejected');
    if (failed?.status === 'rejected') throw failed.reason;
    return pending.length;
}
