import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import mongoose, { Types } from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server-core';
import { MailAccount } from '@/lib/models/Mail';
import { WatchMailbox } from '@/lib/models/Watch';
import { submissionInboxes, validateSubmissionContact } from './inboxes';

let database: MongoMemoryServer;
const organizationId = new Types.ObjectId(), companyId = new Types.ObjectId();
const otherCompany = new Types.ObjectId(), otherOrg = new Types.ObjectId();
beforeAll(async () => { database = await MongoMemoryServer.create(); await mongoose.connect(database.getUri('submission_inboxes')); }, 120_000);
afterAll(async () => { await mongoose.disconnect(); await database.stop(); });
beforeEach(async () => { await Promise.all([MailAccount.deleteMany({}), WatchMailbox.deleteMany({})]); });

describe('submission inbox scope', () => {
    it('lists shared and company inboxes from both systems without exposing credentials', async () => {
        await MailAccount.create([
            { organizationId, companyId, emailAddress: 'company@example.org', refreshTokenSealed: 'secret-one' },
            { organizationId, emailAddress: 'shared@example.org', refreshTokenSealed: 'secret-two', needsReauth: true },
            { organizationId, companyId: otherCompany, emailAddress: 'other-company@example.org', refreshTokenSealed: 'secret-three' },
            { organizationId: otherOrg, companyId, emailAddress: 'other-org@example.org', refreshTokenSealed: 'secret-four' },
        ]);
        await WatchMailbox.create([
            { organizationId, emailAddress: 'scanner@example.org', refreshTokenSealed: 'secret-five' },
            { organizationId: otherOrg, emailAddress: 'other-scanner@example.org', refreshTokenSealed: 'secret-six' },
        ]);
        const list = await submissionInboxes(organizationId, companyId);
        expect(list.map(item => item.email)).toEqual(['company@example.org', 'scanner@example.org', 'shared@example.org']);
        expect(list[2].connected).toBe(false);
        expect(JSON.stringify(list)).not.toMatch(/secret-|refreshToken/);
        for (const inbox of list) expect(Object.keys(inbox).sort()).toEqual([...(inbox.companyId ? ['companyId'] : []), 'connected', 'email', 'id', 'kind', 'label']);
    });
    it('rejects malformed, cross-tenant, cross-company, disconnected and deleted connections', async () => {
        const mail = await MailAccount.create({ organizationId, companyId: otherCompany, emailAddress: 'other@example.org', refreshTokenSealed: 'synthetic' });
        const contact = { email: 'LISTINGS@example.org', inboxKind: 'mail', inboxId: String(mail._id) };
        expect(await validateSubmissionContact(organizationId, companyId, contact)).toMatchObject({ ok: false });
        await MailAccount.updateOne({ _id: mail._id }, { $unset: { companyId: '' } });
        expect(await validateSubmissionContact(organizationId, companyId, contact)).toMatchObject({ ok: true, contact: { email: 'listings@example.org' } });
        expect(await validateSubmissionContact(otherOrg, companyId, contact)).toMatchObject({ ok: false });
        await MailAccount.updateOne({ _id: mail._id }, { $set: { needsReauth: true } });
        expect(await validateSubmissionContact(organizationId, companyId, contact)).toMatchObject({ ok: false, error: expect.stringContaining('Reconnect') });
        await MailAccount.deleteOne({ _id: mail._id });
        expect(await validateSubmissionContact(organizationId, companyId, contact)).toMatchObject({ ok: false });
        for (const raw of [undefined, { ...contact, email: 'not email' }, { ...contact, inboxId: 'bad-id' }]) expect(await validateSubmissionContact(organizationId, companyId, raw)).toMatchObject({ ok: false });
    });
    it('reuses a read-only scanner inbox, permits an explicitly configured alias, and checks its status', async () => {
        const watch = await WatchMailbox.create({ organizationId, emailAddress: 'replies@example.org', refreshTokenSealed: 'synthetic' });
        const contact = { email: 'alias@example.org', inboxKind: 'watch', inboxId: String(watch._id) };
        expect(await validateSubmissionContact(organizationId, companyId, contact)).toEqual({ ok: true, contact });
        expect(await validateSubmissionContact(otherOrg, companyId, contact)).toMatchObject({ ok: false });
        await WatchMailbox.updateOne({ _id: watch._id }, { $set: { status: 'needs_reauth' } });
        expect(await validateSubmissionContact(organizationId, companyId, contact)).toMatchObject({ ok: false, error: expect.stringContaining('Reconnect') });
        await WatchMailbox.collection.updateOne({ _id: watch._id }, { $unset: { status: '' } });
        expect(await validateSubmissionContact(organizationId, companyId, contact)).toMatchObject({ ok: false });
    });
});
