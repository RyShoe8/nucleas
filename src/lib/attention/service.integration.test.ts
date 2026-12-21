import { teammateNames, updateTeammate } from '@/lib/companies/teammates';
import { BrandVoice } from '@/lib/models/BrandVoice';
import { ProviderBillingAccount } from '@/lib/models/ProviderBillingAccount';
import {beforeAll,afterAll,beforeEach,it,expect,vi} from 'vitest';
import mongoose,{Types} from 'mongoose';
import {MongoMemoryServer} from 'mongodb-memory-server-core';
const mocks=vi.hoisted(()=>({companies:vi.fn(),activity:vi.fn(),viewer:vi.fn()}));
vi.mock('@/lib/companies/companyProfile',()=>({listCompanyProfiles:mocks.companies,loadCompanyViewer:mocks.viewer}));
vi.mock('@/lib/activity/activity',()=>({listActivity:mocks.activity}));
vi.mock('@/lib/services/email',()=>({sendEmail:vi.fn()}));
import {attentionFor} from './service';
import {setJobAttention,jobAttentionStates} from './jobDismissal';
import {JobAttentionDismissal} from '@/lib/models/JobAttentionDismissal';
import {sendDueAttentionDigests} from './digest';
import {AttentionPreference} from '@/lib/models/AttentionPreference';
import {AttentionSnooze} from '@/lib/models/AttentionSnooze';
import User from '@/lib/models/User';
import {CompanyTeam} from '@/lib/models/CompanyTeam';
import {Job,JobRun} from '@/lib/models/Job';
import {LinkOpportunity} from '@/lib/models/LinkOpportunity';
import {PublishDelivery} from '@/lib/models/Publishing';
import Employee from '@/lib/models/Employee';
import {VideoProject,VideoRender,VideoFile} from '@/lib/models/VideoStudio';
import {AudioGeneration} from '@/lib/models/AudioGeneration';
import {ThreeDProject} from '@/lib/models/ThreeDProject';
import {companyAssignments,availableReviewers,ensureEmployeeIdentity} from '@/lib/companies/teamAssignments';
import type {CompanyProfile,CompanyViewer} from '@/lib/companies/companyProfile';
import {buildOffice} from '@/components/os/modules/office/officeState';
import {makeWorld} from '@/components/os/modules/office/officeSimulation';
let db:MongoMemoryServer;
const org=new Types.ObjectId(),company=new Types.ObjectId(),person=new Types.ObjectId(),employee=new Types.ObjectId(),foreign=new Types.ObjectId();
const owner:CompanyViewer={userId:String(org),organizationId:org,employeeId:null,role:'Administrator'};
const colleague:CompanyViewer={...owner,userId:String(person),employeeId:String(employee),role:'User'};
it('shows low provider balances only to administrators, including when there are no companies', async () => {
  mocks.companies.mockResolvedValue([]);
  await ProviderBillingAccount.create({ organizationId: String(org), name: 'OpenRouter', provider: 'openrouter', source: 'api', balanceMicros: 100, thresholdMicros: 1000, checkedAt: new Date(), lowSince: new Date() });
  expect(await attentionFor(owner)).toMatchObject([{ moduleId: 'ai-budgets', title: 'OpenRouter: low credit balance' }]);
  expect(await attentionFor(colleague)).toEqual([]);
});
const profile={id:String(company),name:'Our company',teamEmployeeIds:[String(employee)]} as CompanyProfile;
const createJob=(extra:Record<string,unknown>={})=>Job.create({organizationId:org,companyId:company,createdByUserId:org,request:'Create a useful campaign',teamRole:'marketing',status:'active',design:{title:'Campaign'},...extra});
it('honors an older refill snooze across credit alert types and timestamps for one admin until expiry', async () => {
 mocks.companies.mockResolvedValue([]);
 const account = await ProviderBillingAccount.create({ organizationId: String(org), name: 'Test provider', provider: 'openrouter', source: 'api', balanceMicros: 100, thresholdMicros: 1000, checkedAt: new Date(), lowSince: new Date() });
 const [item] = await attentionFor(owner);
 expect(item).toBeDefined();
 await AttentionSnooze.create({ organizationId: org, userId: org, itemId: `provider-refill:${account._id}:123456`, until: new Date(Date.now() + 86400000) });
 expect(await attentionFor(owner)).toEqual([]);
 expect(await attentionFor({ ...owner, userId: String(person) })).toHaveLength(1);
 await AttentionSnooze.updateMany({}, { $set: { until: new Date(0) } });
 expect(await attentionFor(owner)).toHaveLength(1);
 await ProviderBillingAccount.updateOne({ _id: account._id }, { $set: { lowSince: null } });
 expect(await attentionFor(owner)).toEqual([]);
});
beforeAll(async()=>{db=await MongoMemoryServer.create();await mongoose.connect(db.getUri('attention_test'));});
afterAll(async()=>{await mongoose.disconnect();await db.stop();});
beforeEach(async()=>{
 await mongoose.connection.dropDatabase();mocks.companies.mockResolvedValue([profile]);mocks.activity.mockResolvedValue([]);
 await CompanyTeam.syncIndexes();
 await Employee.create({_id:employee,organizationId:String(org),userId:person,name:'Human reviewer',role:'User'});
});
it('routes audio review to the assigned human and requester, resolves it without sending a job email',async()=>{
 await CompanyTeam.create({organizationId:org,companyId:company,role:'video',active:true,remit:'Produce reviewed video and audio',reviewerEmployeeId:employee,updatedBy:org});
 const run=await AudioGeneration.create({organizationId:org,companyId:company,projectId:new Types.ObjectId(),userId:org,request:{kind:'music'},status:'ready'});
 expect((await attentionFor(colleague)).find(i=>i.id===`audio:${run._id}`)?.payload.audioId).toBe(String(run._id));
 expect((await attentionFor(owner)).some(i=>i.id===`audio:${run._id}`)).toBe(true);
 await AudioGeneration.updateOne({_id:run._id},{$set:{status:'accepted'}});
 expect((await attentionFor(colleague)).some(i=>i.id===`audio:${run._id}`)).toBe(false);
});
it('routes a saved 3D review to the creative reviewer and clears it on approval',async()=>{
 await CompanyTeam.create({organizationId:org,companyId:company,role:'creative',active:true,remit:'Create assets',reviewerEmployeeId:employee,updatedBy:org});
 const project=await ThreeDProject.create({organizationId:org,companyId:company,userId:String(org),title:'Product model',revision:2,sourceId:new Types.ObjectId(),review:'ready'});
 expect(await attentionFor(colleague)).toMatchObject([{moduleId:'desk',title:'Product model',payload:{deskTool:'three-d',projectId:String(project._id)}}]);
 expect(await attentionFor({...owner,userId:String(foreign),role:'User'})).toEqual([]);
 await ThreeDProject.updateOne({_id:project._id},{$set:{review:'approved'}});expect(await attentionFor(colleague)).toEqual([]);
});
it('routes a background video preview through the assigned reviewer and removes it after approval',async()=>{
 const projectId=new Types.ObjectId(),sourceId=new Types.ObjectId(),renderId=new Types.ObjectId(),outputId=new Types.ObjectId();
 await CompanyTeam.create({organizationId:org,companyId:company,role:'video',displayName:'Video editor',remit:'Produce videos',reviewerEmployeeId:employee,updatedBy:org});
 await VideoProject.create({_id:projectId,organizationId:org,companyId:company,userId:org,title:'Gameplay trailer',editor:'filmcraft',sourceId,latestRenderId:renderId});
 await VideoRender.create({_id:renderId,organizationId:org,companyId:company,projectId,userId:org,sourceId,revision:1,editor:'filmcraft',status:'completed',outputFileId:outputId});
 await VideoFile.create({_id:outputId,organizationId:org,companyId:company,projectId,userId:org,name:'preview.mp4',extension:'mp4',kind:'render',size:100,sha256:'e'.repeat(64),state:'complete',sourceId});
 expect(await attentionFor(colleague)).toMatchObject([{moduleId:'desk',title:'Gameplay trailer',employeeName:(await teammateNames(org)).video,payload:{deskTool:'video',projectId:String(projectId),renderId:String(renderId)}}]);
 await VideoFile.updateOne({_id:outputId},{$set:{approvedAt:new Date()}});expect(await attentionFor(colleague)).toEqual([]);
});
it('opens standalone audio reviews in Audio Studio and excludes inaccessible companies',async()=>{
 const project=await VideoProject.create({organizationId:org,companyId:company,userId:org,title:'Podcast audio',editor:'filmcraft',studio:'audio'});
 const run=await AudioGeneration.create({organizationId:org,companyId:company,projectId:project._id,userId:org,request:{kind:'narration'},status:'ready'});
 expect((await attentionFor(owner)).find(i=>i.id===`audio:${run._id}`)).toMatchObject({moduleId:'desk',payload:{deskTool:'audio',projectId:String(project._id),audioId:String(run._id)}});
 mocks.companies.mockResolvedValue([]);expect(await attentionFor(owner)).toEqual([]);
});
it('shows the link action once without an extra run approval, including previously saved decisions',async()=>{
 const job=await createJob({design:{skill:'link_building',title:'Link building'}});
 const run=await JobRun.create({organizationId:org,companyId:company,jobId:job._id,status:'needs_review',startedAt:new Date()});
 const link=await LinkOpportunity.create({organizationId:org,companyId:company,jobId:job._id,runId:run._id,status:'recommended',fingerprint:'listing',opportunityUrl:'https://directory.org/add',values:{},sources:[]});
 const items=await attentionFor(owner);expect(items).toHaveLength(1);expect(items[0].id).toBe(`work:${job._id}`);
 await LinkOpportunity.updateOne({_id:link._id},{$set:{status:'saved'}});
 expect(await attentionFor(owner)).toEqual([]);
});
it('routes every outstanding run to the assigned human, with no history display cutoff',async()=>{
 const job=await createJob();
 await CompanyTeam.create({organizationId:org,companyId:company,role:'marketing',displayName:'Growth editor',remit:'Grow the audience',reviewerEmployeeId:employee,updatedBy:org});
 const runs=await JobRun.insertMany(Array.from({length:25},()=>({organizationId:org,companyId:company,jobId:job._id,status:'needs_review',startedAt:new Date()})));
 expect(await attentionFor(owner)).toEqual([]);
 const items=await attentionFor(colleague);expect(items).toHaveLength(25);const name=(await teammateNames(org)).marketing;expect(items.every(i=>i.employeeName===name && i.moduleId==='desk' && i.payload.employeeName===name && i.payload.deskTool==='work')).toBe(true);
 expect(JSON.parse(new URL(items[0].href).searchParams.get('payload')!).runId).toBe(String(runs[0]._id));
 await JobRun.updateMany({jobId:job._id},{$set:{status:'completed'}});expect(await attentionFor(colleague)).toEqual([]);
});
it('groups old and new link opportunities into one stable responsibility notice and snoozes the group',async()=>{
 const job=await createJob({design:{skill:'link_building',title:'Link building'}});
 const old=await JobRun.create({organizationId:org,companyId:company,jobId:job._id,status:'completed',startedAt:new Date()});
 const latest=await JobRun.create({organizationId:org,companyId:company,jobId:job._id,status:'needs_review',startedAt:new Date()});
 for(const [index,run] of [old,latest].entries())await LinkOpportunity.create({organizationId:org,companyId:company,jobId:job._id,runId:run._id,fingerprint:`listing-${index}`,opportunityUrl:`https://directory${index}.org/add`,status:index?'recommended':'approved',values:{},...(index?{}:{submission:{state:'uncertain'}})});
 const [notice]=await attentionFor(owner);
 expect(await attentionFor(owner)).toHaveLength(1);
 expect(notice.id).toBe(`work:${job._id}`);expect(notice.detail).toContain('2 pending decisions');
 expect(notice.payload.opportunityId).toBeUndefined();expect(notice.payload.runId).toBeUndefined();
 expect(JSON.parse(new URL(notice.href).searchParams.get('payload')!)).toEqual(notice.payload);
 await AttentionSnooze.create({organizationId:org,userId:org,itemId:notice.id,until:new Date(Date.now()+86400000)});
 expect(await attentionFor(owner)).toEqual([]);
 await AttentionSnooze.deleteMany({});
 await LinkOpportunity.updateOne({runId:latest._id},{$set:{status:'rejected'}});
 expect(await attentionFor(owner)).toMatchObject([{id:notice.id,detail:'Check whether the destination received the listing'}]);
 expect(await LinkOpportunity.countDocuments({jobId:job._id})).toBe(2);
});
it('notifies about manual and uncertain submissions, not submissions still in flight',async()=>{
 const job=await createJob();
 await LinkOpportunity.create({organizationId:org,companyId:company,jobId:job._id,runId:new Types.ObjectId(),fingerprint:'link',opportunityUrl:'https://directory.org/add',status:'approved',values:{},submission:{state:'queued'}});
 expect(await attentionFor(owner)).toEqual([]);
 await LinkOpportunity.updateMany({jobId:job._id},{$set:{'submission.state':'manual'}});
 expect((await attentionFor(owner))[0]?.detail).toMatch(/finish the directory listing/i);
 await LinkOpportunity.updateMany({jobId:job._id},{$set:{'submission.state':'uncertain'}});
 expect((await attentionFor(owner))[0]?.detail).toMatch(/received the listing/i);
});
it.each(['manual','uncertain'])('defers an older %s link notice during a rerun and restores unresolved work afterwards',async state=>{
 const job=await createJob({design:{skill:'link_building',title:'Link building'}});
 const old=await JobRun.create({organizationId:org,companyId:company,jobId:job._id,status:'needs_review',startedAt:new Date(),createdAt:new Date(Date.now()-60000)});
 const link=await LinkOpportunity.create({organizationId:org,companyId:company,jobId:job._id,runId:old._id,fingerprint:'pending',opportunityUrl:'https://directory.org/add',status:'approved',values:{},submission:{state}});
 expect((await attentionFor(owner)).map(item=>item.id)).toEqual([`work:${job._id}`]);
 const retry=await JobRun.create({organizationId:org,companyId:company,jobId:job._id,status:'running',queuedAt:new Date(),startedAt:new Date()});
 expect(await attentionFor(owner)).toEqual([]);
 await JobRun.updateOne({_id:retry._id},{$set:{executionStartedAt:new Date()}});
 expect(await attentionFor(owner)).toEqual([]);
 expect(await LinkOpportunity.findById(link._id).lean()).toMatchObject({status:'approved',submission:{state}});
 await JobRun.updateOne({_id:retry._id},{$set:{status:'completed'}});
 expect((await attentionFor(owner)).map(item=>item.id)).toEqual([`work:${job._id}`]);
});
it('stays quiet while a failed run will be retried, and asks once it keeps failing or only a person can fix it',async()=>{
 const job=await createJob({nextRunAt:new Date(Date.now()+86400000)});
 const fail=(ago:number,extra={})=>JobRun.create({organizationId:org,companyId:company,jobId:job._id,status:'failed',error:'No verified opportunity was found.',startedAt:new Date(),createdAt:new Date(Date.now()-ago),...extra});
 await fail(5000);await fail(4000);
 expect(await attentionFor(owner)).toEqual([]);
 await fail(3000);
 expect((await attentionFor(owner))[0]?.detail).toMatch(/last 3 runs failed/i);
 await JobRun.create({organizationId:org,companyId:company,jobId:job._id,status:'completed',startedAt:new Date(),createdAt:new Date(Date.now()-2000)});
 await fail(1000);
 expect(await attentionFor(owner)).toEqual([]);
 await fail(0,{error:'The monthly budget cannot reserve this run.'});
 expect((await attentionFor(owner))[0]?.detail).toMatch(/only you can change/i);
});
it('does not ask a person to finish a directory Nucleas moved on from',async()=>{
 const job=await createJob();
 await LinkOpportunity.create({organizationId:org,companyId:company,jobId:job._id,runId:new Types.ObjectId(),fingerprint:'moved',opportunityUrl:'https://directory.org/add',status:'approved',values:{},submission:{state:'manual',movedOn:true}});
 expect(await attentionFor(owner)).toEqual([]);
});
it('hides stale assignment and run-review notices while retrying, without hiding unrelated work',async()=>{
 const job=await createJob({status:'failed'});
 await JobRun.create({organizationId:org,companyId:company,jobId:job._id,status:'needs_review',startedAt:new Date(),createdAt:new Date(Date.now()-60000)});
 await JobRun.create({organizationId:org,companyId:company,jobId:job._id,status:'running',startedAt:new Date()});
 const other=await createJob({status:'needs_answers'});
 expect((await attentionFor(owner)).map(item=>item.payload.jobId)).toEqual([String(other._id)]);
});
it('never leaks another organization or inaccessible company through assignments or links',async()=>{
 const job=await createJob({status:'proposed'});
 await createJob({organizationId:foreign,status:'proposed'});
 await createJob({companyId:foreign,status:'failed'});
 const items=await attentionFor(owner);expect(items).toHaveLength(1);expect(items[0].payload.jobId).toBe(String(job._id));
 mocks.companies.mockResolvedValue([]);expect(await attentionFor(owner)).toEqual([]);
});
it('keeps specialists in the same field distinct in assignments, office desks and review recipients', async () => {
 const specialist = new Types.ObjectId();
 await updateTeammate(org,String(org),'marketing',{name:'Morgan'});
 const lead = await CompanyTeam.create({ organizationId: org, companyId: company, role: 'marketing', active: true, displayName: 'Morgan', remit: 'Grow the company', updatedBy: org,
   specialists: [{ _id: specialist, displayName: 'Avery', active: true, specialty: 'Content editor', remit: 'Improve casino review quality', reviewerEmployeeId: employee }] });
 await createJob({ status: 'proposed', assignedMemberId: specialist });
 await createJob({ status: 'proposed' });
 expect((await attentionFor(colleague)).map(i => i.employeeName)).toEqual(['Avery']);
 expect((await attentionFor(owner)).map(i => i.employeeName)).toEqual(['Morgan']);
 const assignments = await companyAssignments(org, [String(company)]);
 const marketing = assignments.filter(m => m.role === 'marketing' && m.active);
 expect(marketing.map(m => m.id)).toEqual([String(lead._id), String(specialist)]);
 const rooms = buildOffice({ companies: [{ id: String(company), name: 'Our company' }], assignments, jobs: [], today: [], activity: [] });
 const people = makeWorld(rooms).people;
 expect(people.map(p => p.desk.name)).toEqual(['Morgan', 'Avery']);
 expect(new Set(people.map(p => p.id)).size).toBe(2);
 expect(people[0].id).toBe(`${company}:marketing`);
 expect(people[1].id).toBe(`${company}:${specialist}`);
 expect(people[0].home.point).not.toEqual(people[1].home.point);
});
it('falls back to the organization owner if the linked employee no longer exists',async()=>{
 await createJob({status:'failed'});
 await CompanyTeam.create({organizationId:org,companyId:company,role:'marketing',remit:'Grow audience',reviewerEmployeeId:foreign,updatedBy:org});
 expect(await attentionFor(owner)).toHaveLength(1);expect(await attentionFor(colleague)).toHaveLength(0);
});
it('removes posted deliveries and includes failures needing intervention',async()=>{
 const job=await createJob(),id=new Types.ObjectId();
 await PublishDelivery.collection.insertOne({_id:id,organizationId:org,companyId:company,jobId:job._id,status:'ready',platform:'facebook',createdAt:new Date()});
 expect((await attentionFor(owner))[0].payload.deliveryId).toBe(String(id));
 await PublishDelivery.updateOne({_id:id},{$set:{status:'posted'}});expect(await attentionFor(owner)).toEqual([]);
 await JobRun.create({organizationId:org,companyId:company,jobId:job._id,status:'failed',startedAt:new Date()});expect((await attentionFor(owner))[0].detail).toContain('failed');
});
it('notifies the existing job list as well as the assigned reviewer without duplicate items',async()=>{
 const job=await createJob({publishing:{notifyUserIds:[String(org),String(person),String(person)]}});
 await CompanyTeam.create({organizationId:org,companyId:company,role:'marketing',remit:'Grow audience',reviewerEmployeeId:employee,updatedBy:org});
 const run=await JobRun.create({organizationId:org,companyId:company,jobId:job._id,status:'needs_review',startedAt:new Date()});
 const delivery=new Types.ObjectId();
 await PublishDelivery.collection.insertOne({_id:delivery,organizationId:org,companyId:company,jobId:job._id,status:'ready',platform:'bluesky',createdAt:new Date()});
 const expected=[`delivery:${delivery}`,`run:${run._id}`].sort();
 expect((await attentionFor(owner)).map(i=>i.id).sort()).toEqual(expected);
 expect((await attentionFor(colleague)).map(i=>i.id).sort()).toEqual(expected);
 await Job.updateOne({_id:job._id},{$set:{'publishing.notifyUserIds':[]}});
 expect(await attentionFor(owner)).toEqual([]);
 expect((await attentionFor(colleague)).map(i=>i.id).sort()).toEqual(expected);
 await JobRun.updateOne({_id:run._id},{$set:{status:'completed'}});
 await PublishDelivery.updateOne({_id:delivery},{$set:{status:'posted'}});
 expect(await attentionFor(colleague)).toEqual([]);
});
it('uses notify lists for failures and proposed work without granting access to other jobs or companies',async()=>{
 const job=await createJob({status:'proposed',publishing:{notifyUserIds:[String(person)]}});
 await createJob({status:'proposed'});
 await createJob({organizationId:foreign,status:'failed',publishing:{notifyUserIds:[String(person)]}});
 await createJob({companyId:foreign,status:'proposed',publishing:{notifyUserIds:[String(person)]}});
 expect((await attentionFor(colleague)).map(i=>i.payload.jobId)).toEqual([String(job._id)]);
 await Job.updateOne({_id:job._id},{$set:{status:'active'}});
 const run=await JobRun.create({organizationId:org,companyId:company,jobId:job._id,status:'failed',startedAt:new Date()});
 expect((await attentionFor(colleague)).map(i=>i.id)).toEqual([`run:${run._id}`]);
 mocks.companies.mockResolvedValue([]);
 expect(await attentionFor(colleague)).toEqual([]);
});
it('keeps job alerts in Nucleas until that recipient opts into a due email summary',async()=>{
 const now=new Date('2026-11-20T18:00:00Z');
 const job=await createJob({publishing:{notifyUserIds:[String(person)]}});
 const run=await JobRun.create({organizationId:org,companyId:company,jobId:job._id,status:'needs_review',startedAt:now});
 await User.collection.insertOne({_id:person,organizationId:String(org),email:'notify@example.test'});
 mocks.viewer.mockResolvedValue(colleague);
 const send=vi.fn();
 const [notice]=await attentionFor(colleague);
 expect(notice.payload.runId).toBe(String(run._id));
 expect(await sendDueAttentionDigests(now,send)).toEqual({checked:0,sent:0});
 const pref=await AttentionPreference.create({organizationId:org,userId:person,intervalMinutes:0,nextDigestAt:now});
 expect(await sendDueAttentionDigests(now,send)).toEqual({checked:0,sent:0});
 expect(send).not.toHaveBeenCalled();
 await AttentionPreference.updateOne({_id:pref._id},{$set:{intervalMinutes:30}});
 expect(await sendDueAttentionDigests(now,send)).toEqual({checked:1,sent:1});
 expect(send).toHaveBeenCalledWith(expect.objectContaining({to:'notify@example.test',text:expect.stringContaining(notice.href)}));
 expect(await sendDueAttentionDigests(now,send)).toEqual({checked:0,sent:0});
 await JobRun.updateOne({_id:run._id},{$set:{status:'completed'}});
 expect(await sendDueAttentionDigests(new Date(now.getTime()+30*60000),send)).toEqual({checked:1,sent:0});
 expect(send).toHaveBeenCalledTimes(1);
});
it('assigns only existing work and explicit staff, including a renamed specialist',async()=>{
 await createJob();
 await CompanyTeam.create({organizationId:org,companyId:company,role:'creative',active:true,displayName:'Motion artist',specialty:'Short product demos',remit:'Create assets',updatedBy:org});
 await CompanyTeam.create({organizationId:org,companyId:company,role:'tester',active:true,remit:'Reserved',updatedBy:org});
 await updateTeammate(org,String(org),'creative',{name:'Motion artist'});
 const staff=await companyAssignments(org,[String(company)]);expect(staff.filter(s=>s.active).map(s=>s.role).sort()).toEqual(['creative','marketing']);
 expect(staff.find(s=>s.role==='creative')).toMatchObject({displayName:'Motion artist',specialty:'Short product demos'});
 expect((await companyAssignments(foreign,[String(company)])).some(s=>s.active)).toBe(false);
});
it('adds one desk per assigned employee and retains that employee when their work finishes',async()=>{
 const job=await createJob();
 const world=async()=>makeWorld(buildOffice({companies:[{...profile,relationship:'owned'}],assignments:await companyAssignments(org,[String(company)]),jobs:[],activity:[],today:[]}));
 const first=await world();expect(first.people).toHaveLength(1);
 await Job.updateOne({_id:job._id},{$set:{status:'done'}});
 expect((await world()).people.map(p=>p.id)).toEqual(first.people.map(p=>p.id));
 await CompanyTeam.create({organizationId:org,companyId:company,role:'creative',active:true,updatedBy:org,remit:'Make images'});
 expect((await world()).people).toHaveLength(2);
 await CompanyTeam.updateOne({organizationId:org,companyId:company,role:'creative'},{$set:{active:false}});
 expect((await world()).people).toHaveLength(1);
});
it('lists human contacts only from this organization who already have company access',async()=>{
 await Employee.create({organizationId:String(org),userId:foreign,name:'Unassigned colleague',role:'User'});
 await Employee.create({organizationId:String(foreign),userId:foreign,name:'Outside manager',role:'Manager'});
 const reviewers=await availableReviewers(org,profile);expect(reviewers.map(r=>r.id)).toEqual([String(employee)]);
});
it('uses the same organization teammate across company briefs, even on concurrent first loads',async()=>{
 const second=new Types.ObjectId();
 const names=await Promise.all([ensureEmployeeIdentity(org,String(company),'marketing'),ensureEmployeeIdentity(org,String(company),'marketing'),ensureEmployeeIdentity(org,String(second),'marketing')]);
 expect(names[0]).toBe(names[1]);expect(names[0]).toBe(names[2]);expect(await CompanyTeam.countDocuments()).toBe(2);
 await updateTeammate(org,String(org),'marketing',{name:'Morgan'});
 const staff=await companyAssignments(org,[String(company),String(second)]);
 expect(staff.find(s=>s.companyId===String(company)&&s.role==='marketing')?.displayName).toBe('Morgan');
 expect(await ensureEmployeeIdentity(org,String(second),'marketing')).toBe('Morgan');
});

it('dismisses only my attention until a new run without changing results, schedule or other reviewers',async()=>{
 const next=new Date(Date.now()+86400000);
 const job=await createJob({nextRunAt:next,publishing:{notifyUserIds:[String(person)]}});
 const run=await JobRun.create({organizationId:org,companyId:company,jobId:job._id,status:'needs_review',startedAt:new Date()});
 await JobAttentionDismissal.syncIndexes();
 expect(await setJobAttention(owner,String(job._id),String(run._id))).toEqual({ok:true});
 expect(await attentionFor(owner)).toEqual([]);
 expect(await attentionFor(colleague)).toHaveLength(1);
 expect((await Job.findById(job._id).lean())?.nextRunAt).toEqual(next);
 expect((await JobRun.findById(run._id).lean())?.status).toBe('needs_review');
 expect((await jobAttentionStates(owner,[{id:String(job._id),latestRunId:String(run._id)}])).get(String(job._id))?.attentionDismissed).toBe(true);
 expect(await setJobAttention(owner,String(job._id),undefined,true)).toEqual({ok:true});
 expect(await attentionFor(owner)).toHaveLength(1);
 await setJobAttention(owner,String(job._id),String(run._id));
 const newer=await JobRun.create({organizationId:org,companyId:company,jobId:job._id,status:'failed',blocker:'Budget admission',startedAt:new Date()});
 expect((await attentionFor(owner)).some(i=>i.id===`run:${newer._id}`)).toBe(true);
 expect(await setJobAttention(owner,String(job._id),String(run._id))).toMatchObject({ok:false,status:409});
 mocks.companies.mockResolvedValue([]);
 expect(await setJobAttention(owner,String(job._id),String(newer._id))).toMatchObject({ok:false,status:404});
});
it('can dismiss a proposal before its first run and resurfaces it on the first run',async()=>{
 const job=await createJob({status:'proposed'});
 await setJobAttention(owner,String(job._id),'not-run');expect(await attentionFor(owner)).toEqual([]);
 await JobRun.create({organizationId:org,companyId:company,jobId:job._id,status:'needs_review',startedAt:new Date()});
 expect((await attentionFor(owner)).length).toBeGreaterThan(0);
});

it('does not ask for Voice approval when only writing samples were saved before a failed generation', async () => {
  const job = await createJob({ status: 'proposed', design: { title: 'Voice', skill: 'brand_voice' } });
  await BrandVoice.create({ organizationId: org, companyId: company, persona: '   ', examples: 'Our writing sample', status: 'draft', revision: 1, updatedByUserId: org });
  await JobRun.create({ organizationId: org, companyId: company, jobId: job._id, status: 'failed', dryRun: true, startedAt: new Date() });
  const items = await attentionFor(owner);
  expect(items).toHaveLength(1); expect(items[0].payload.jobId).toBe(String(job._id));
  expect(items[0].detail).toContain('Generation failed');
  await BrandVoice.updateOne({ companyId: company }, { $set: { persona: 'Write clear, practical advice for homeowners with an approachable and knowledgeable tone.' } });
  const distinct = await attentionFor(owner);
  expect(distinct).toHaveLength(2); // A real saved draft and an independent failed attempt both remain actionable.
});
it('a concrete run review replaces the generic proposed-work notice, while separate reviews remain', async () => {
  const job = await createJob({ status: 'proposed' });
  await JobRun.create({ organizationId: org, companyId: company, jobId: job._id, status: 'needs_review', dryRun: true, startedAt: new Date() });
  const items = await attentionFor(owner); expect(items).toHaveLength(1); expect(items[0].id).toMatch(/^run:/);
  await JobRun.updateMany({ jobId: job._id }, { $set: { status: 'running' } });
  expect(await attentionFor(owner)).toEqual([]);
});

it('routes primary and specialist work to every assigned reviewer without exposing it to others', async () => {
 const secondUser = new Types.ObjectId(), second = new Types.ObjectId();
 await Employee.create({_id:second,organizationId:String(org),userId:secondUser,name:'Second reviewer',role:'User'});
 const specialist = new Types.ObjectId();
 await CompanyTeam.create({organizationId:org,companyId:company,role:'marketing',remit:'Grow audience',updatedBy:org,
   reviewerEmployeeIds:[employee,second], specialists:[{_id:specialist,displayName:'Editor',remit:'Write articles',reviewerEmployeeIds:[employee,second]}]});
 const primaryJob = await createJob({status:'proposed'});
 const specialistJob = await createJob({status:'proposed',assignedMemberId:specialist});
 for (const user of [colleague,{...colleague,userId:String(secondUser),employeeId:String(second)}]) {
   const ids = (await attentionFor(user)).map(i=>i.payload.jobId);
   expect(ids).toContain(String(primaryJob._id)); expect(ids).toContain(String(specialistJob._id));
 }
 expect(await attentionFor(owner)).toEqual([]);
 await CompanyTeam.updateMany({},{$set:{reviewerEmployeeIds:[],reviewerEmployeeId:employee}});
 expect((await attentionFor(owner)).some(i=>i.payload.jobId===String(primaryJob._id))).toBe(true);
 expect((await attentionFor(colleague)).some(i=>i.payload.jobId===String(primaryJob._id))).toBe(false);
});
it('asks one question when a company has no free directories left and the last run found nothing',async()=>{
 const job=await createJob({status:'active',nextRunAt:new Date(Date.now()+86400000),design:{skill:'link_building',title:'Link building'},leadStock:{exhaustedAt:new Date()}});
 const run=await JobRun.create({organizationId:org,companyId:company,jobId:job._id,status:'completed',outcomeKind:'research_progress',startedAt:new Date()});
 expect((await attentionFor(owner))[0]?.detail).toContain('Include paid listings in the search, or pause this job?');
 await Job.updateOne({_id:job._id},{$set:{'linkBuilding.listings':'include_paid'}});
 expect(await attentionFor(owner)).toEqual([]);
 await Job.updateOne({_id:job._id},{$set:{'linkBuilding.listings':'free_only'}});
 await JobRun.updateOne({_id:run._id},{$unset:{outcomeKind:1}});
 expect(await attentionFor(owner)).toEqual([]);
});
