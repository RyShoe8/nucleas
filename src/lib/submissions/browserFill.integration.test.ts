import {beforeAll,afterAll,beforeEach,it,expect,vi} from 'vitest';
import mongoose,{Types} from 'mongoose';
import {MongoMemoryServer} from 'mongodb-memory-server-core';
const mocks=vi.hoisted(()=>({company:vi.fn()}));
vi.mock('@/lib/companies/companyProfile',()=>({getCompanyProfile:mocks.company,isCompanyManager:(viewer:{role:string})=>viewer.role==='Administrator'}));
import {createBrowserFill,consumeBrowserFill} from './browserFill';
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
