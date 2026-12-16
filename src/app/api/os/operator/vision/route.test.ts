import {it,expect,beforeEach,afterEach,vi} from 'vitest';
import {NextRequest} from 'next/server';
import {GET,POST} from './route';
import {visionPolicy,OperatorApproval} from '@/lib/operator/visionPolicy';
import mongoose from 'mongoose';
import {MongoMemoryServer} from 'mongodb-memory-server-core';
import {beforeAll,afterAll} from 'vitest';
const state=vi.hoisted(()=>({organizationId:'f'.repeat(24),userId:'b'.repeat(24),role:'Administrator',model:'test-vision'}));
vi.mock('@/lib/companies/osRouteContext',()=>({requireCompanyViewer:async()=>state}));
vi.mock('@/lib/companies/companyProfile',()=>({getCompanyProfile:async(_:unknown,id:string)=>id==='a'.repeat(24)?{}:null,listCompanyProfiles:async()=>[]}));
vi.mock('@/lib/models/User',()=>({default:{exists:async()=>false}}));
vi.mock('@/lib/ai/engine/select',()=>({selectModel:async()=>({primary:{free:true,profileId:'route',label:'Free',model:state.model}})}));
let db:MongoMemoryServer;
beforeAll(async()=>{db=await MongoMemoryServer.create();await mongoose.connect(db.getUri());});
afterAll(async()=>{await mongoose.disconnect();await db.stop();});
beforeEach(async()=>{
    await OperatorApproval.deleteMany({});
    for(const name of ['NUCLEAS_OPERATOR_PILOTS','NUCLEAS_OPERATOR_VISION_PROFILES','NUCLEAS_OPERATOR_DISABLED'])vi.stubEnv(name,'');
    state.role='Administrator';state.model='test-vision';
});
afterEach(()=>vi.unstubAllEnvs());
const companyId='a'.repeat(24);
const org={organizationId:state.organizationId};
const browser={...org,companyId};
function req(company?:string,body?:unknown){
    return new NextRequest('https://localhost/api/os/operator/vision'+(company?'?company='+company:''),body?{method:'POST',body:JSON.stringify(body)}:{});
}
it('separates company observation from opt-in desktop images, and never switches on visual execution',async()=>{
    const {key}=await (await GET(req(companyId))).json();
    expect((await POST(req(undefined,{key,enabled:true}))).status).toBe(409);
    expect((await POST(req(companyId,{key,enabled:true}))).status).toBe(200);
    expect(await visionPolicy(browser)).toMatchObject({mode:'observe',profiles:['route'],model:state.model});
    expect((await visionPolicy(org)).profiles).toHaveLength(0);
    expect((await visionPolicy({...browser,organizationId:'d'.repeat(24)})).profiles).toHaveLength(0);
    await POST(req(companyId,{enabled:false}));
    expect((await visionPolicy(browser)).mode).toBe('off');
});
it('refuses changed routes, non-admin writes, inaccessible companies and disabled deployment policy',async()=>{
    const {key}=await (await GET(req())).json();
    state.model='different';
    expect((await POST(req(undefined,{key,enabled:true}))).status).toBe(409);
    expect((await GET(req('d'.repeat(24)))).status).toBe(404);
    state.role='User';
    expect((await POST(req(undefined,{key,enabled:true}))).status).toBe(403);
    state.role='Administrator';
    vi.stubEnv('NUCLEAS_OPERATOR_DISABLED','1');
    expect((await POST(req(undefined,{key,enabled:true}))).status).toBe(409);
    expect(await OperatorApproval.countDocuments()).toBe(0);
});
