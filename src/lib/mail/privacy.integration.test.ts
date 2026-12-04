import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import mongoose, { Types } from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server-core';
import type { CompanyViewer } from '@/lib/companies/companyProfile';
import { MailAccount, MailMessage, PersonalMailRule } from '@/lib/models/Mail';
import { listAccounts, removeAccount, updateAccount, completeGmailConnection } from './accounts';
import { listThreads, getThread, mailCounts, applyThreadAction, moveThread, teachFilter, sendMail, fetchAttachment } from './messages';
import { summarizeThread, draftReply, jobFromThread } from './ai';
import { GMAIL_SCOPES } from './gmailOAuth';
import { loadOrgTriageData } from './triageContext';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/companies/companyProfile', () => ({ listCompanyProfiles: async () => [], getCompanyProfile: async () => null }));
vi.mock('@/lib/ai/engine/ask', () => ({ ask: vi.fn() }));
let db: MongoMemoryServer;
const org = new Types.ObjectId();
const owner: CompanyViewer = { organizationId: org, userId: String(new Types.ObjectId()), role: 'User', employeeId: null };
const other: CompanyViewer = { ...owner, userId: String(new Types.ObjectId()), role: 'Administrator' };
let accountId: string, messageId: string;
beforeAll(async () => { db = await MongoMemoryServer.create(); await mongoose.connect(db.getUri('mail_privacy')); }, 120000);
afterAll(async () => { vi.unstubAllEnvs(); await mongoose.disconnect(); await db.stop(); });
beforeEach(async () => {
  await Promise.all([MailAccount.deleteMany({}), MailMessage.deleteMany({}), PersonalMailRule.deleteMany({})]);
  const account = await MailAccount.create({ organizationId: org, emailAddress: 'private@example.org', createdByUserId: owner.userId, refreshTokenSealed: 'not-a-real-token' });
  accountId = String(account._id);
  const message = await MailMessage.create({ organizationId: org, accountId, gmailId: 'g1', threadId: 't1', internalDate: new Date(), subject: 'Private subject', bodyText: 'Private body', from: { email: 'sender@example.org' }, inInbox: true, unread: true, triage: { bucket: 'normal' }, attachments: [{ filename: 'private.txt', attachmentId: 'a1', size: 1 }] });
  messageId = String(message._id);
});

describe('personal Gmail isolation', () => {
  it('keeps dismissed mail unread and available, returning the thread on a new message', async () => {
    const through = new Date();
    await MailMessage.updateOne({_id: messageId}, {$set: {'triage.bucket': 'important', [`needsDismissed.${owner.userId}`]: through}});
    expect(await listThreads(owner, {view: 'unread', needsUserId: owner.userId})).toEqual([]);
    expect(await listThreads(owner, {view: 'inbox'})).toHaveLength(1);
    expect((await MailMessage.findById(messageId))?.unread).toBe(true);
    await MailMessage.create({organizationId: org, accountId, gmailId: 'new', threadId: 't1', internalDate: new Date(through.getTime() + 1000), unread: true, inInbox: true, triage: {bucket: 'important'}});
    expect(await listThreads(owner, {view: 'unread', needsUserId: owner.userId})).toHaveLength(1);
    expect(await listThreads(other, {view: 'unread', needsUserId: other.userId})).toEqual([]);
    await MailMessage.updateMany({accountId}, {$set: {labels: ['SPAM']}});
    expect(await listThreads(owner, {view: 'inbox'})).toEqual([]);
    expect(await listThreads(owner, {view: 'spam'})).toHaveLength(1);
    expect(await listThreads(other, {view: 'spam'})).toEqual([]);
  });

  it('keeps learned filters and private contacts within their owner’s mail context', async () => {
    const second = await MailAccount.create({ organizationId: org, emailAddress: 'other@example.org', createdByUserId: other.userId, refreshTokenSealed: 'test-only' });
    await MailMessage.updateOne({ _id: messageId }, { $set: { sent: true, to: [{ email: 'private-contact@example.net' }] } });
    await MailMessage.create({ organizationId: org, accountId: second._id, gmailId: 'g2', threadId: 't2', internalDate: new Date(), sent: true, to: [{ email: 'other-contact@example.net' }] });
    await PersonalMailRule.create([
      { organizationId: org, createdByUserId: owner.userId, kind: 'allow', type: 'sender', value: 'sender@example.org' },
      { organizationId: org, createdByUserId: other.userId, kind: 'block', type: 'sender', value: 'sender@example.org' },
    ]);
    const mine = await loadOrgTriageData(org, [], new Types.ObjectId(owner.userId));
    const theirs = await loadOrgTriageData(org, [], new Types.ObjectId(other.userId));
    expect([...mine.ownAddresses]).toEqual(['private@example.org']);
    expect([...theirs.ownAddresses]).toEqual(['other@example.org']);
    expect([...mine.knownContacts]).toEqual(['private-contact@example.net']);
    expect([...theirs.knownContacts]).toEqual(['other-contact@example.net']);
    expect(mine.rules).not.toEqual(theirs.rules);
  });
  it('lets a regular owner read their own mailbox, but no other role can list or read it', async () => {
    expect(await listAccounts(owner)).toHaveLength(1);
    expect(await listThreads(owner, {})).toHaveLength(1);
    expect(await getThread(owner, accountId, 't1')).toHaveLength(1);
    expect((await mailCounts(owner))?.inbox).toBe(1);
    for (const role of ['User', 'Manager', 'Administrator'] as const) {
      const viewer = { ...other, role };
      expect(await listAccounts(viewer)).toEqual([]);
      expect(await listThreads(viewer, {})).toEqual([]);
      expect(await listThreads(viewer, { accountId })).toEqual([]);
      expect(await listThreads(viewer, { companyAccountIds: [accountId] })).toEqual([]);
      expect(await getThread(viewer, accountId, 't1')).toBeNull();
      expect((await mailCounts(viewer))?.inbox).toBe(0);
    }
  });

  it('denies guessed IDs for writes, attachments, and AI before any provider access', async () => {
    const fetcher = vi.fn();
    expect(await applyThreadAction(other, { accountId, threadId: 't1', action: 'trash' }, fetcher)).toMatchObject({ status: 404 });
    expect(await moveThread(other, { accountId, threadId: 't1', bucket: 'suspicious' })).toMatchObject({ status: 404 });
    expect(await teachFilter(other, { accountId, threadId: 't1', verdict: 'spam' }, fetcher)).toMatchObject({ status: 404 });
    expect(await sendMail(other, { accountId, to: 'someone@example.org', subject: 'No', text: 'No' }, fetcher)).toMatchObject({ status: 404 });
    expect(await fetchAttachment(other, messageId, 'a1', fetcher)).toBeNull();
    expect(await summarizeThread(other, accountId, 't1')).toMatchObject({ status: 404 });
    expect(await draftReply(other, { accountId, threadId: 't1' })).toMatchObject({ status: 404 });
    expect(await jobFromThread(other, { accountId, threadId: 't1' })).toMatchObject({ status: 404 });
    expect(await updateAccount(other, accountId, { label: 'Stolen' })).toMatchObject({ status: 404 });
    expect(await removeAccount(other, accountId)).toMatchObject({ status: 404 });
    expect(fetcher).not.toHaveBeenCalled();
    expect(await MailMessage.countDocuments({ _id: messageId, trashed: false })).toBe(1);
  });

  it('does not grant access through company labels, ownerless legacy rows, or another tenant', async () => {
    await MailAccount.updateOne({ _id: accountId }, { $set: { companyId: new Types.ObjectId() } });
    expect(await listAccounts(other)).toEqual([]);
    expect(await listAccounts({ ...owner, organizationId: new Types.ObjectId() })).toEqual([]);
    await MailAccount.updateOne({ _id: accountId }, { $unset: { createdByUserId: 1 } });
    expect(await listAccounts(owner)).toEqual([]);
    expect(await getThread(owner, accountId, 't1')).toBeNull();
  });

  it('cannot take over stored mail by reconnecting its Google account as another user', async () => {
    vi.stubEnv('GOOGLE_MAIL_CLIENT_ID', 'test-client'); vi.stubEnv('GOOGLE_MAIL_CLIENT_SECRET', 'test-secret');
    const fetcher = vi.fn().mockResolvedValueOnce(new Response(JSON.stringify({ access_token: 'test', refresh_token: 'test-refresh', scope: GMAIL_SCOPES.join(' ') })))
      .mockResolvedValueOnce(new Response(JSON.stringify({ emailAddress: 'private@example.org' })));
    expect(await completeGmailConnection(other, { code: 'test', redirectUri: 'https://example.org/callback' }, fetcher)).toMatchObject({ ok: false });
    expect(String((await MailAccount.findById(accountId))?.createdByUserId)).toBe(owner.userId);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
});

it('shows sent replies even when the inbox filter excludes outgoing mail, without confusing an original sent message for a reply',async()=>{
 await MailMessage.updateOne({_id:messageId},{$set:{unread:false,forwardedAt:new Date()}});
 await MailMessage.create({organizationId:org,accountId,gmailId:'reply1',threadId:'t1',internalDate:new Date(),sent:true,inInbox:false,inReplyToHeader:'<original@example.org>',referencesHeader:'<original@example.org>'});
 expect((await listThreads(owner,{view:'inbox'}))?.[0]).toMatchObject({responseStatus:'both',unread:false});
 expect(await listThreads(other,{view:'inbox'})).toEqual([]);
 await MailMessage.updateOne({_id:messageId},{$set:{unread:true}});
 expect((await listThreads(owner,{view:'inbox'}))?.[0]).toMatchObject({responseStatus:'both',unread:true});
});
