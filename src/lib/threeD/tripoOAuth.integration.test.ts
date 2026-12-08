import {beforeAll,afterAll,beforeEach,afterEach,it,expect,vi} from 'vitest';
import mongoose,{Types} from 'mongoose';
import {MongoMemoryServer} from 'mongodb-memory-server-core';
import {ThreeDAccount,ThreeDOAuthState} from '@/lib/models/ThreeDAccount';
import {startTripoOAuth,finishTripoOAuth,tripoCallback,tripoAccessToken} from './tripoOAuth';
const viewer={organizationId:new Types.ObjectId(),userId:'a'.repeat(24),employeeId:null,role:'Administrator' as const};let db:MongoMemoryServer;
beforeAll(async()=>{db=await MongoMemoryServer.create();await mongoose.connect(db.getUri());});
afterAll(async()=>{await mongoose.disconnect();await db.stop();});afterEach(()=>vi.unstubAllGlobals());
beforeEach(async()=>{await Promise.all([ThreeDAccount.deleteMany({}),ThreeDOAuthState.deleteMany({})]);vi.stubGlobal('fetch',vi.fn(async(url:string)=>new Response(JSON.stringify(url.endsWith('/register')?{client_id:'nucleas-test'}:{access_token:'synthetic-access',refresh_token:'synthetic-refresh',token_type:'Bearer',expires_in:3600}))));});
it('binds PKCE and single-use state to the initiating user and stores encrypted credentials',async()=>{
    const url=new URL(await startTripoOAuth(viewer,'https://nucleas.app')),state=url.searchParams.get('state')!;
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    expect(url.searchParams.get('redirect_uri')).toBe('https://nucleas.app/api/os/three-d/tripo/callback');
    await expect(finishTripoOAuth({...viewer,userId:'b'.repeat(24)},state,'code')).rejects.toThrow('expired');
    await finishTripoOAuth(viewer,state,'code');await expect(finishTripoOAuth(viewer,state,'code')).rejects.toThrow('expired');
    const hidden=await ThreeDAccount.findOne().lean();expect(hidden?.sealed).toBeUndefined();
    const stored=await ThreeDAccount.findOne().select('+sealed').lean();expect(stored!.sealed).not.toContain('synthetic');
    expect(await tripoAccessToken(viewer)).toBe('synthetic-access');
    await expect(tripoAccessToken({...viewer,userId:'b'.repeat(24)})).rejects.toThrow('Connect');
});
it('rejects unapproved callback origins',()=>{for(const origin of ['https://evil.example','https://nucleas.app.evil.example','https://nucleas.app/path'])expect(()=>tripoCallback(origin)).toThrow();});
it('does not consume an expired callback',async()=>{
    const state=new URL(await startTripoOAuth(viewer,'https://nucleas.app')).searchParams.get('state')!;
    await ThreeDOAuthState.updateMany({},{$set:{expiresAt:new Date(0)}});
    await expect(finishTripoOAuth(viewer,state,'code')).rejects.toThrow('expired');expect(await ThreeDAccount.countDocuments()).toBe(0);
});
