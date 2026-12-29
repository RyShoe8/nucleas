import {beforeAll,afterAll,beforeEach,it,expect,vi} from 'vitest';
import mongoose,{Types} from 'mongoose';
import {MongoMemoryServer} from 'mongodb-memory-server-core';
const mocks=vi.hoisted(()=>({company:vi.fn()}));
vi.mock('@/lib/companies/companyProfile',()=>({getCompanyProfile:mocks.company,loadCompanyViewer:async()=>viewer,isCompanyManager:(viewer:{role:string})=>viewer.role==='Administrator'}));
vi.mock('./inboxes',()=>({validateSubmissionContact:async()=>({ok:true,contact:{email:'approved@example.com',inboxKind:'mail',inboxId:String(org)}})}));
import {claimWorkerFallback,createBrowserFill,consumeBrowserFill,localSubmissionEvent} from './browserFill';
import {LocalListingAttempt} from '@/lib/models/LocalListingAttempt';
import {listingMetrics} from '@/lib/operator/metrics';
import {BrowserFillHandoff} from '@/lib/models/BrowserFillHandoff';
import {Job} from '@/lib/models/Job';
import {LinkOpportunity} from '@/lib/models/LinkOpportunity';
import type {CompanyViewer} from '@/lib/companies/companyProfile';
let db:MongoMemoryServer;const org=new Types.ObjectId(),company=new Types.ObjectId();
const viewer={organizationId:org,userId:String(org),role:'Administrator',employeeId:null} as CompanyViewer;
beforeAll(async()=>{db=await MongoMemoryServer.create();await mongoose.connect(db.getUri());});
afterAll(async()=>{await mongoose.disconnect();await db.stop();});
beforeEach(async()=>{await mongoose.connection.dropDatabase();mocks.company.mockResolvedValue({name:'Example'});});
async function fixture(){const job=await Job.create({organizationId:org,companyId:company,createdByUserId:org,status:'active',request:'Find listings',submissionContact:{email:'approved@example.com',inboxId:String(new Types.ObjectId()),inboxKind:'mail'}});return LinkOpportunity.create({organizationId:org,companyId:company,jobId:job._id,runId:new Types.ObjectId(),fingerprint:'directory',opportunityUrl:'https://directory.org/add',targetUrl:'https://company.example',status:'approved',values:{submission_fields:[{label:'Password',value:'do-not-transfer'},{label:'Contact email',value:'wrong@example.com'}],submission_copy:'Approved copy'},sources:[]});}
it('transfers only prepared company fields with a hashed, expiring, single-use bearer',async()=>{
 const row=await fixture(),result=await createBrowserFill(viewer,String(row._id));if(!result.url)throw Error(result.error);
 const token=new URL(result.url).hash.slice(1),saved=await BrowserFillHandoff.findOne().lean();expect(JSON.stringify(saved)).not.toContain(token);
 const packet=await consumeBrowserFill(token);expect(packet.fields).toContainEqual({label:'Contact email',value:'approved@example.com'});expect(JSON.stringify(packet)).not.toContain('do-not-transfer');expect(await consumeBrowserFill(token)).toBeNull();
 expect((await LinkOpportunity.findById(row._id).lean())?.status).toBe('approved');
});
it('rejects inaccessible or already uncertain submissions and expired handoffs',async()=>{
 const row=await fixture();expect(await createBrowserFill({...viewer,role:'User'},String(row._id))).toMatchObject({status:403});
 expect(await createBrowserFill({...viewer,organizationId:new Types.ObjectId()},String(row._id))).toMatchObject({status:404});
 mocks.company.mockResolvedValueOnce(null);expect(await createBrowserFill(viewer,String(row._id))).toMatchObject({status:404});
 const result=await createBrowserFill(viewer,String(row._id));if(!result.url)throw Error(result.error);
 await BrowserFillHandoff.updateMany({},{$set:{expiresAt:new Date(0)}});expect(await consumeBrowserFill(new URL(result.url).hash.slice(1))).toBeNull();
 await LinkOpportunity.updateOne({_id:row._id},{$set:{submission:{state:'uncertain'}}});expect(await createBrowserFill(viewer,String(row._id))).toMatchObject({status:409});
});

it('gives only one browser custody and never promotes fill or local-only tokens',async()=>{
 const row=await fixture();
 mocks.company.mockResolvedValue({name:'Example',websites:['company.org']});
 await Job.updateOne({_id:row.jobId},{$set:{'design.skill':'link_building'}});
 await LinkOpportunity.updateOne({_id:row._id},{$set:{'values.listing_cost':'free',targetUrl:'https://company.org/'}});
 async function start(execute=true,auto=true){
    const result=await createBrowserFill(viewer,String(row._id),execute,auto);
    if(!result.url)throw Error(result.error);
    return new URL(result.url).hash.slice(1);
 }
 for(const token of [await start(false),await start(true,false)]){
    expect(await claimWorkerFallback(token)).toBeNull();
    expect(await consumeBrowserFill(token)).toBeTruthy();
 }
 const local=await start();
 expect(await consumeBrowserFill(local)).toBeTruthy();
 expect(await claimWorkerFallback(local)).toBeNull();
 const remote=await start();
 expect(await claimWorkerFallback(remote)).toMatchObject({opportunityId:String(row._id)});
 expect(await consumeBrowserFill(remote)).toBeNull();
 expect(await claimWorkerFallback(remote)).toBeNull();
 const race=await start();
 expect((await Promise.all([consumeBrowserFill(race),claimWorkerFallback(race)])).filter(Boolean)).toHaveLength(1);
 const changed=await start();
 await LinkOpportunity.updateOne({_id:row._id},{$set:{status:'saved'}});
 expect(await claimWorkerFallback(changed)).toBeNull();
});
it('reserves one free send across concurrent browsers and saves the pending receipt once',async()=>{
 const row=await fixture();
 mocks.company.mockResolvedValue({name:'Example',websites:['company.org']});
 await Job.updateOne({_id:row.jobId},{$set:{'design.skill':'link_building'}});
 await LinkOpportunity.updateOne({_id:row._id},{$set:{'values.listing_cost':'free',targetUrl:'https://company.org/'}});
 const start=await createBrowserFill(viewer,String(row._id),true);
 if(!start.url)throw Error(start.error);
 const {executionToken}=await consumeBrowserFill(new URL(start.url).hash.slice(1));
 expect(await localSubmissionEvent(executionToken,'opened')).toBe(true);
 expect(await localSubmissionEvent(executionToken,'assisted')).toBe(true);
 expect(await localSubmissionEvent(executionToken,'opened')).toBe(true);
 const visits=await LocalListingAttempt.find({organizationId:org}).lean();
 expect(visits).toHaveLength(1);
 expect(visits[0].assisted).toBe(true);
 expect(JSON.stringify(visits)).not.toContain(executionToken);
 expect(JSON.stringify(visits)).not.toContain('company.org');
 const before=await LinkOpportunity.findById(row._id).lean();
 expect(before?.submission).toBeUndefined();
 const measure=(item:NonNullable<typeof before>)=>listingMetrics([item],new Date(0),new Date(),new Date(1),undefined,visits).get(String(row.jobId));
 expect(measure(before!)?.after).toMatchObject({attempts:1,local:1,localUnsent:1,confirmed:0});
 expect(await localSubmissionEvent(executionToken,'pending')).toBe(false);
 const claims=await Promise.all([1,2].map(()=>localSubmissionEvent(executionToken,'reserve')));
 expect(claims.filter(Boolean)).toHaveLength(1);
 expect(await localSubmissionEvent(executionToken,'pending')).toBe(true);
 expect(await localSubmissionEvent(executionToken,'pending')).toBe(true);
 const saved=await LinkOpportunity.findById(row._id).lean();
 expect(saved?.submission?.receipt?.progress).toBe('awaiting_moderation');
 expect(saved?.submission).toMatchObject({executor:'local',writeState:'confirmed'});
 expect(measure(saved!)?.after).toMatchObject({attempts:1,local:1,localUnsent:0,confirmed:1,assisted:1,pending:1,costPerReceipt:0});
 expect(measure(saved!)?.pilot?.byExecutor).toEqual([expect.objectContaining({executor:'local',attempts:1,receipts:1,handoffsPerAttempt:null})]);
 expect(saved?.history.filter(entry=>entry.status==='submitted')).toHaveLength(1);
});
