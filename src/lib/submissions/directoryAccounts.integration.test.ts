import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import mongoose, { Types } from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server-core';
import { DirectoryAccount } from '@/lib/models/DirectoryAccount';
import { directoryAccountExists, directoryCredentials, recordDirectoryAccount } from './directoryAccounts';

let db: MongoMemoryServer;
const scope = { organizationId: String(new Types.ObjectId()), companyId: String(new Types.ObjectId()), origin: 'https://directory.org', email: 'listings@company.example' };
beforeAll(async () => { vi.stubEnv('NUCLEAS_SECRETS_KEY', 'synthetic-directory-account-test-key'); db = await MongoMemoryServer.create(); await mongoose.connect(db.getUri('directory_accounts')); await DirectoryAccount.init(); }, 120000);
beforeEach(async () => { await DirectoryAccount.deleteMany({}); });
afterAll(async () => { await mongoose.disconnect(); await db.stop(); vi.unstubAllEnvs(); });
it('stores a strong encrypted password before registration and reuses it for sign-in', async () => {
    const credentials = await directoryCredentials(scope, 'register', 'first-attempt');
    expect(credentials.password.length).toBeGreaterThanOrEqual(32);
    const visible = await DirectoryAccount.findOne().lean();
    expect(visible).not.toHaveProperty('passwordSealed');
    const stored = await DirectoryAccount.findOne().select('+passwordSealed').lean();
    expect(JSON.stringify(stored)).not.toContain(credentials.password);
    expect(await directoryAccountExists(scope)).toBe(true);
    expect(await directoryCredentials(scope, 'sign_in', 'next-attempt')).toEqual(credentials);
    await expect(directoryCredentials(scope, 'register', 'duplicate')).rejects.toThrow('already attempted');
});
it('allows one registration claim across concurrent runs and never changes its password', async () => {
    const results = await Promise.allSettled([directoryCredentials(scope, 'register', 'a'), directoryCredentials(scope, 'register', 'b')]);
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    expect(await DirectoryAccount.countDocuments()).toBe(1);
});
it('keeps companies and organizations separate and records verification independently of listings', async () => {
    await directoryCredentials(scope, 'register', 'a');
    for (const other of [{...scope, companyId:String(new Types.ObjectId())},{...scope, organizationId:String(new Types.ObjectId())}]) {
        expect(await directoryAccountExists(other)).toBe(false);
        await expect(directoryCredentials(other, 'sign_in', 'b')).rejects.toThrow('no saved login');
    }
    await recordDirectoryAccount(scope, {origin:scope.origin,email:scope.email,status:'verified',passwordManaged:true});
    expect(await DirectoryAccount.findOne().lean()).toMatchObject({state:'verified',verifiedAt:expect.any(Date)});
});
it('remembers a manually created account without inventing or replacing its password', async()=>{
    await recordDirectoryAccount(scope,{origin:scope.origin,email:scope.email,status:'signed_in',passwordManaged:false});
    expect(await directoryAccountExists(scope)).toBe(true);
    await expect(directoryCredentials(scope,'register','duplicate')).rejects.toThrow('already attempted');
    await expect(directoryCredentials(scope,'sign_in','resume')).rejects.toThrow('entered manually');
    expect(await DirectoryAccount.findOne().select('+passwordSealed').lean()).not.toHaveProperty('passwordSealed');
});
it('preserves an existing managed login when a human completes sign-in',async()=>{
    const saved=await directoryCredentials(scope,'register','first');
    await recordDirectoryAccount(scope,{origin:scope.origin,email:scope.email,status:'signed_in',passwordManaged:false});
    expect(await directoryCredentials(scope,'sign_in','resume')).toEqual(saved);
});
