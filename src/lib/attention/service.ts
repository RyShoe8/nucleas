import { hasReviewableVoice } from '@/lib/brandVoice/readiness';
import { browserHandoffAction } from '@/lib/work/handoff';
import { reviewerIds } from '@/lib/companies/reviewers';
import { AttentionSnooze } from '@/lib/models/AttentionSnooze';
import { lowBalanceAttention, exhaustedCreditAttention } from '@/lib/ai/billing/accounts';
import { jobAttentionStates } from './jobDismissal';
import {AudioGeneration} from '@/lib/models/AudioGeneration';
import 'server-only';
import { teammateNames } from '@/lib/companies/teammates';
import { Types } from 'mongoose';
import { listCompanyProfiles, type CompanyViewer } from '@/lib/companies/companyProfile';
import { CompanyTeam } from '@/lib/models/CompanyTeam';
import Employee from '@/lib/models/Employee';
import { Job, JobRun } from '@/lib/models/Job';
import { BuildRequest } from '@/lib/models/BuildRequest';
import { PublishDelivery } from '@/lib/models/Publishing';
import { LinkOpportunity } from '@/lib/models/LinkOpportunity';
import { BrandVoice } from '@/lib/models/BrandVoice';
import { MarketingPlan } from '@/lib/models/MarketingPlan';
import { CapabilityApproval } from '@/lib/models/Capability';
import { WorkResponsibility } from '@/lib/models/WorkResponsibility';
import {VideoProject,VideoRender,VideoFile} from '@/lib/models/VideoStudio';
import {ThreeDProject} from '@/lib/models/ThreeDProject';
import { workAgreementSchema } from '@/lib/work/agreements';
import { listActivity } from '@/lib/activity/activity';
import { TEAM, teamRoleFor, type TeamRole } from '@/lib/companies/teamRoles';
import { attentionLink, attentionSnoozeKey, type AttentionItem } from './types';
import { failureRequest, FAILURES_BEFORE_ASKING } from '@/lib/work/failure';
import { answerFor, cleanQuestions } from './answers';

/** Current work, not an accumulating notification log. Resolved requests disappear automatically. */
export async function attentionFor(viewer: CompanyViewer): Promise<AttentionItem[]> {
  const companies = await listCompanyProfiles(viewer);
  const byCompany = new Map(companies.map(c => [c.id, c]));
  const scope = { organizationId: viewer.organizationId, companyId: { $in: companies.map(c => new Types.ObjectId(c.id)) } };
  const [members, people, jobs, builds, other, voices, plans, approvals] = await Promise.all([
    CompanyTeam.find(scope).select('companyId role displayName identityName reviewerEmployeeId reviewerEmployeeIds specialists').lean(),
    Employee.find({ organizationId: String(viewer.organizationId), userId: { $type: 'objectId' } }).select('userId').lean(),
    Job.find({ ...scope, status: { $nin: ['archived', 'rejected'] } }).select('companyId teamRole assignedMemberId design.title design.skill design.category design.questions request status updatedAt error lastRunAt nextRunAt publishing.notifyUserIds linkBuilding.listings leadStock.exhaustedAt').lean(),
    BuildRequest.find({ ...scope, status: { $in: ['proposed', 'ready', 'failed'] } }).select('companyId teamRole assignedMemberId title status updatedAt error').lean(),
    listActivity(viewer, { complete: true, excludeBuilds: true }),
    BrandVoice.find({...scope,status:'draft',revision:{$gt:0}}).select('companyId persona updatedAt').lean(),
    MarketingPlan.find({...scope,status:'draft'}).select('companyId updatedAt').lean(),
    CapabilityApproval.find({...scope,status:'pending',expiresAt:{$gt:new Date()}}).select('companyId capabilityId createdAt').lean(),
  ]);
  const userByEmployee = new Map(people.map(p => [String(p._id), String(p.userId)]));
  const names = await teammateNames(viewer.organizationId);
  const items: AttentionItem[] = [];
  const add = (id: string, companyId: string, role: TeamRole, title: string, detail: string, since: Date | string, moduleId: string, extra: Record<string, string> = {}, notifyUserIds: unknown = []) => {
    const company = byCompany.get(companyId); if (!company) return;
    const primary = members.find(m => String(m.companyId) === companyId && m.role === role);
    const specialist = extra.assignedMemberId ? primary?.specialists?.find(m => String(m._id) === extra.assignedMemberId) : undefined;
    const member = specialist ? { ...specialist, identityName: '' } : primary;
    const recipients = reviewerIds(member).map(id => userByEmployee.get(id)).filter(Boolean);
    if (!recipients.length) recipients.push(String(viewer.organizationId));
    // Existing job notify lists add recipients; they never replace the assigned reviewer or grant company access.
    const explicitlyNotified = Array.isArray(notifyUserIds) && notifyUserIds.includes(viewer.userId);
    if (!recipients.includes(viewer.userId) && !explicitlyNotified) return;
    const payload = { companyId, companyName: company.name, role, ...extra };
    items.push({ id, companyId, companyName: company.name, employeeName: specialist ? specialist.displayName : names[role] ?? TEAM[role].name,
      title: title.slice(0, 180), detail: detail.slice(0, 500), since: new Date(since).toISOString(), moduleId, payload, href: attentionLink(moduleId, payload) });
  };
  const ids = jobs.map(j => j._id), byJob = new Map(jobs.map(j => [String(j._id), j]));
  // No display-list cap and no five-run cutoff: every outstanding review is included.
  const [reviews, deliveries, links, latestRuns] = await Promise.all([
    JobRun.find({ ...scope, jobId: { $in: ids }, status: 'needs_review' }).select('jobId updatedAt dryRun').lean(),
    PublishDelivery.find({ ...scope, jobId: { $in: ids }, $or:[{status:'ready',heldFor:{$ne:'reddit'}},{status:{$in:['failed','uncertain']}}] }).select('jobId platform status createdAt error').lean(),
    LinkOpportunity.find({ ...scope, jobId: { $in: ids }, status: { $in: ['recommended', 'approved'] }, 'submission.state': { $nin: ['queued', 'submitting'] }, 'submission.movedOn': { $ne: true } }).select('jobId status submission.state submission.receipt.stop.reasons submission.receipt.stop.nextAction submission.receipt.handoff.expiresAt updatedAt').lean(),
    JobRun.aggregate<{ _id: Types.ObjectId; run: { _id: Types.ObjectId; status: string; updatedAt: Date; dryRun: boolean; outcomeKind?: string } }>([
      { $match: { ...scope, jobId: { $in: ids } } }, { $sort: { createdAt: -1, _id: -1 } },
      { $group: { _id: '$jobId', run: { $first: { _id: '$_id', status: '$status', updatedAt: '$updatedAt', dryRun: '$dryRun', outcomeKind: '$outcomeKind' } } } },
    ]),
  ]);
  const jobItem = (jobId: string, id: string, detail: string, at: Date, extra: Record<string, string> = {}) => {
    const job = byJob.get(jobId); if (!job) return;
    add(id, String(job.companyId), teamRoleFor(job), job.design?.title || 'Team assignment', detail, at, 'work', { jobId, ...(job.assignedMemberId ? { assignedMemberId: String(job.assignedMemberId) } : {}), ...extra }, job.publishing?.notifyUserIds);
  };
  const latestById = new Map(latestRuns.map(r => [String(r._id), r.run]));
  // Queued research also has status=running. Older decisions remain saved, but
  // are not an interruption while the team is actively reassessing this work.
  const inFlight = new Set(latestRuns.filter(r => r.run.status === 'running').map(r => String(r._id)));
  const reviewJobs = new Set(reviews.map(r => String(r.jobId)));
  for (const job of jobs) {
    if (inFlight.has(String(job._id))) continue;
    const latest = latestById.get(String(job._id));
    // A concrete run review or in-flight run supersedes the generic assignment prompt.
    if (job.status === 'proposed' && (latest?.status === 'running' || reviewJobs.has(String(job._id)))) continue;
    const detail = job.status === 'needs_answers' ? 'Answer the open questions' : job.status === 'proposed' ? latest?.status === 'failed' ? 'Generation failed. Review the error, then retry or reject.' : 'Review the proposed work before starting' : job.status === 'failed' ? job.error || 'This assignment needs help' : null;
    if (detail) jobItem(String(job._id), `job:${job._id}:${job.status}`, detail, job.updatedAt);
  }
  const linkReviews = reviews.filter(r => byJob.get(String(r.jobId))?.design?.skill === 'link_building');
  const representedRuns = new Set((await LinkOpportunity.find({ ...scope, jobId: { $in: ids }, runId: { $in: linkReviews.map(r => r._id) } }).distinct('runId')).map(String));
  for (const r of reviews) if (!inFlight.has(String(r.jobId)) && !representedRuns.has(String(r._id))) jobItem(String(r.jobId), `run:${r._id}`, r.dryRun ? 'Review the trial result' : 'Review the finished result', r.updatedAt, { runId: String(r._id) });
  for (const d of deliveries) jobItem(String(d.jobId), `delivery:${d._id}`, d.status === 'uncertain' ? `Check whether the ${d.platform} delivery arrived` : d.status === 'failed' ? `Resolve the ${d.platform} delivery failure` : `Review or complete the ${d.platform} post`, d.createdAt, { deliveryId: String(d._id) });
  for (const link of links) {
    if (inFlight.has(String(link.jobId))) continue;
    const action = browserHandoffAction(link.submission?.receipt);
    const detail = action ?? (link.submission?.state === 'uncertain' ? 'Check whether the destination received the listing'
      : link.submission?.state === 'needs_human' ? 'Finish the required human step for this listing' : link.submission?.state === 'manual' ? 'Finish the directory listing'
      : link.status === 'approved' ? 'Submit the approved listing' : 'Review a directory listing');
    jobItem(String(link.jobId), `link:${link._id}`, detail, link.updatedAt, { opportunityId: String(link._id) });
  }
  // A failed run that will simply be tried again is not a request. Repeated failures, or ones only a person can clear, are.
  const failedJobs = latestRuns.filter(r => r.run.status === 'failed' && !r.run.dryRun && ['active', 'ready'].includes(byJob.get(String(r._id))?.status ?? ''));
  await Promise.all(failedJobs.map(async r => {
    const recent = await JobRun.find({ jobId: r._id, dryRun: { $ne: true } }).sort({ createdAt: -1, _id: -1 }).limit(FAILURES_BEFORE_ASKING).select('status error blocker').lean();
    const detail = failureRequest(recent, byJob.get(String(r._id))?.nextRunAt);
    if (detail) jobItem(String(r._id), `run:${r.run._id}`, detail, r.run.updatedAt);
  }));
  // The saved directories are used up and the last run found nothing new on its own. Only a person can widen the search.
  for (const job of jobs) {
    const last = latestById.get(String(job._id));
    if (job.design?.skill !== 'link_building' || !job.leadStock?.exhaustedAt || !['active', 'ready'].includes(job.status) || job.linkBuilding?.listings === 'include_paid') continue;
    if (last && !last.dryRun && (last.status === 'failed' || last.outcomeKind === 'research_progress')) jobItem(String(job._id), `leads:${job._id}`, 'No free directories are left to check for this company. Include paid listings in the search, or pause this job?', job.leadStock.exhaustedAt);
  }
  for (const b of builds) add(`build:${b._id}:${b.status}`, String(b.companyId), b.teamRole ?? 'engineering', b.title, b.status === 'failed' ? b.error || 'The build needs help' : b.status === 'proposed' ? 'Review the implementation plan' : 'Review the completed code change', b.updatedAt, 'team', { jobId: String(b._id), ...(b.assignedMemberId ? { assignedMemberId: String(b.assignedMemberId) } : {}) });
  for(const v of voices.filter(v => hasReviewableVoice(v.persona)))add(`voice:${v._id}`,String(v.companyId),'marketing','Approve brand voice','Review the saved voice before it is used in content',v.updatedAt,'brand-voice');
  for(const p of plans)add(`plan:${p._id}`,String(p.companyId),'marketing','Approve marketing overview','Review the saved strategy and proposed work',p.updatedAt,'marketing',{kind:'marketing_plan'});
  for(const a of approvals){const role:TeamRole=/^(code|hosting|website)\./.test(a.capabilityId)?'engineering':/^(payments|bank|commerce)\./.test(a.capabilityId)?'operations':a.capabilityId.startsWith('support.')?'support':'marketing';add(`approval:${a._id}`,String(a.companyId),role,a.capabilityId.replace(/[._]/g,' '),'Review the requested external action',a.createdAt,'company',{section:'activity',approvalId:String(a._id)});}
  for (const a of other) if (a.kind !== 'build' && a.companyId && ['you', 'failed'].includes(a.group)) add(`activity:${a.id}:${a.status}`, a.companyId, 'marketing', a.title, a.detail, new Date(0), a.open.window, a.open.payload);
  const responsibilities = await WorkResponsibility.find({ ...scope, status: { $ne: 'archived' }, $or: [{ status: 'proposed' }, { error: { $type: 'string' } }, { 'targets.status': { $in: ['review', 'blocked'] } }] }).lean();
  for (const r of responsibilities) {
    const parsed = workAgreementSchema.safeParse(r.agreement); if (!parsed.success) continue;
    add(`responsibility:${r._id}`, String(r.companyId), parsed.data.role, parsed.data.outcome, r.error || (r.status === 'proposed' ? 'Review the ongoing agreement, quality standard, and budget' : 'Assess target quality or resolve blocked work'), r.updatedAt, 'work', { responsibilityId: String(r._id), ...(parsed.data.assignedMemberId ? { assignedMemberId: parsed.data.assignedMemberId } : {}) });
  }
  const threeDProjects=await ThreeDProject.find({...scope,review:'ready',sourceId:{$exists:true}}).select('title revision companyId userId updatedAt').lean();
  for(const project of threeDProjects)add(`three-d:${project._id}:${project.revision}`,String(project.companyId),'creative',project.title,`Review saved 3D version ${project.revision}`,project.updatedAt,'three-d',{projectId:String(project._id)},[String(project.userId)]);
  const videoProjects=await VideoProject.find({...scope,latestRenderId:{$exists:true}}).select('title sourceId latestRenderId companyId').lean();
  const videoRuns=await VideoRender.find({...scope,_id:{$in:videoProjects.map(p=>p.latestRenderId)},status:{$in:['failed','completed']}}).select('projectId companyId sourceId status error outputFileId userId updatedAt').lean();
  const pendingVideos=new Set((await VideoFile.find({...scope,_id:{$in:videoRuns.map(r=>r.outputFileId).filter(Boolean)},state:'complete',approvedAt:{$exists:false}}).select('_id').lean()).map(f=>String(f._id)));
  for(const run of videoRuns){
    const project=videoProjects.find(p=>String(p._id)===String(run.projectId));if(!project||(run.status==='completed'&&String(project.sourceId)!==String(run.sourceId)))continue;
    if(run.status==='completed'&&!pendingVideos.has(String(run.outputFileId)))continue;
    add(`video:${run._id}`,String(run.companyId),'video',project.title,run.status==='failed'?run.error||'The video render needs help':'Watch and approve the rendered video',run.updatedAt,'video',{projectId:String(run.projectId),renderId:String(run._id)},[String(run.userId)]);
  }
  const audioRuns=await AudioGeneration.find({...scope,status:{$in:['ready','failed']}}).select('companyId projectId userId request.kind status error updatedAt').lean();
  const audioProjects=new Set((await VideoProject.find({...scope,_id:{$in:audioRuns.map(r=>r.projectId)},studio:'audio'}).select('_id').lean()).map(p=>String(p._id)));
  for(const run of audioRuns){
    const standalone=audioProjects.has(String(run.projectId));
    add(`audio:${run._id}`,String(run.companyId),'video',`${run.request.kind.replace('_',' ')} ${run.status==='failed'?'needs help':'ready for review'}`,run.status==='failed'?run.error||'Audio generation needs help':standalone?'Listen, refine and save the audio':'Listen, refine and add the take to your video',run.updatedAt,standalone?'audio':'video',{projectId:String(run.projectId),audioId:String(run._id)},[String(run.userId)]);
  }
  const latestByJob = new Map(latestRuns.map(r => [String(r._id), String(r.run._id)]));
  const attention = await jobAttentionStates(viewer, jobs.map(j => ({ id: String(j._id), latestRunId: latestByJob.get(String(j._id)) })));
  if (viewer.role === 'Administrator') {
    const [low, exhausted] = await Promise.all([lowBalanceAttention(String(viewer.organizationId)), exhaustedCreditAttention(String(viewer.organizationId))]);
    const refillKeys = new Set(exhausted.map(i => i.id.split(':')[1]));
    items.push(...low.filter(i => !refillKeys.has(i.id.split(':')[1])), ...exhausted);
  }
  const questionsByJob = new Map(jobs.filter(j => j.status === 'needs_answers').map(j => [String(j._id), cleanQuestions((j.design as { questions?: unknown } | undefined)?.questions)]));
  const failedRunIds = new Set(latestRuns.filter(r => r.run.status === 'failed' && !r.run.dryRun).map(r => `run:${r.run._id}`));
  for (const item of items) { const answer = answerFor(item, { questionsByJob, failedRunIds }); if (answer) item.answer = answer; }
  const snoozes = await AttentionSnooze.find({ organizationId: viewer.organizationId, userId: viewer.userId, until: { $gt: new Date() } }).select('itemId').lean();
  const hidden = new Set(snoozes.map(s => attentionSnoozeKey(s.itemId)));
  const visible = items.filter(i => !hidden.has(attentionSnoozeKey(i.id)) && !attention.get(i.payload.jobId)?.attentionDismissed);
  const grouped: AttentionItem[] = [], linkWork = new Map<string, AttentionItem[]>();
  for (const item of visible) {
    if (item.moduleId === 'work' && byJob.get(item.payload.jobId)?.design?.skill === 'link_building') {
      const group = linkWork.get(item.payload.jobId) ?? [];
      group.push(item); linkWork.set(item.payload.jobId, group);
    } else grouped.push(item);
  }
  for (const [jobId, group] of linkWork) {
    const first = group[0], id = `work:${jobId}`;
    if (hidden.has(id)) continue;
    // Open the current responsibility, not one historical run or opportunity.
    // Keep the key stable as individual decisions are resolved or added.
    const { runId: _run, opportunityId: _opportunity, deliveryId: _delivery, ...payload } = first.payload;
    const destination = group.length === 1 ? first.payload : payload;
    grouped.push({ ...first, id, payload: destination, href: attentionLink('work', destination), answer: group.length === 1 ? first.answer : undefined,
      detail: group.length === 1 ? first.detail : `${group.length} pending decisions · Review them one at a time`,
      since: group.map(item => item.since).sort()[0],
    });
  }
  return grouped.map(item => {
    if (!item.payload.role) return item;
    const payload = { ...item.payload, employeeName: item.employeeName, deskTool: item.moduleId };
    return { ...item, moduleId: 'desk', payload, href: attentionLink('desk', payload) };
  }).sort((a, b) => a.companyName.localeCompare(b.companyName) || a.since.localeCompare(b.since));
}
