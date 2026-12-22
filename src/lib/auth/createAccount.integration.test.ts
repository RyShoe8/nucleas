import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server-core';
import { NextRequest } from 'next/server';
const mail = vi.hoisted(() => ({ send: vi.fn() }));
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => undefined, set: () => undefined, delete: () => undefined }) }));
vi.mock('@/lib/db/mongodb', () => ({ default: async () => mongoose }));
vi.mock('@/lib/security/rateLimit', () => ({ enforceRateLimit: () => null, rateLimitKey: () => 'test' }));
vi.mock('@/lib/recaptcha/verifyRecaptcha', () => ({ verifyRecaptchaToken: async () => ({ ok: true }), recaptchaFailureResponse: vi.fn() }));
vi.mock('@/lib/services/brevoContactSync', () => ({ syncRegisteredUserToBrevoInBackground: vi.fn() }));
vi.mock('@/lib/services/email', () => ({ sendVerificationEmail: mail.send }));
import Employee from '@/lib/models/Employee';
import Invitation from '@/lib/models/Invitation';
import User from '@/lib/models/User';
import { POST as register } from '@/app/api/auth/register/route';
import { POST as login } from '@/app/api/auth/login/route';
import { createAccount, openInvitation } from './createAccount';

let db: MongoMemoryServer;
beforeAll(async () => { vi.stubEnv('NEXTAUTH_SECRET', 'test-only-session-key-long-enough-for-hs256'); db = await MongoMemoryServer.create(); await mongoose.connect(db.getUri()); }, 120000);
afterAll(async () => { await mongoose.disconnect(); await db?.stop(); vi.unstubAllEnvs(); });
beforeEach(async () => { await Promise.all([User.deleteMany({}), Employee.deleteMany({}), Invitation.deleteMany({})]); mail.send.mockReset().mockResolvedValue(undefined); });

const owner = String(new mongoose.Types.ObjectId()), email = 'kim@example.test', password = 'long-enough-1!';
const post = (body: unknown) => new NextRequest('https://nucleas.app/api/auth', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
const invite = (extra: Record<string, unknown> = {}) => Invitation.create({ email, token: 'invite-token', organizationId: owner, role: 'Manager', expiresAt: new Date(Date.now() + 60_000), invitedBy: owner, ...extra });

describe('creating an account', () => {
  it('gives an email sign-up a workspace of their own that waits for verification and approval', async () => {
    const response = await register(post({ email: 'Kim@Example.test', password, name: 'Kim' }));
    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({ needsEmailVerification: true });
    const user = (await User.findOne({ email }))!;
    expect(user).toMatchObject({ organizationId: String(user._id), registrationApproval: 'pending', emailVerified: false });
    expect(await Employee.findOne({ userId: user._id })).toMatchObject({ role: 'Administrator', name: 'Kim', organizationId: String(user._id) });
  });
  it('leaves nothing behind when the verification email cannot be sent', async () => {
    vi.spyOn(console, 'error').mockImplementationOnce(() => undefined);
    mail.send.mockRejectedValue(new Error('mail down'));
    expect((await register(post({ email, password }))).status).toBe(503);
    expect([await User.countDocuments(), await Employee.countDocuments()]).toEqual([0, 0]);
  });
  it('links the invited employee record and uses up the invitation', async () => {
    const employee = await Employee.create({ name: 'Invited', role: 'Manager', email, organizationId: owner });
    await invite({ employeeId: employee._id });
    const response = await register(post({ email, password, name: 'Kim', invitationToken: 'invite-token' }));
    expect(await response.json()).toMatchObject({ user: { organizationSetupComplete: true } });
    const user = (await User.findOne({ email }))!;
    expect(user).toMatchObject({ organizationId: owner, registrationApproval: 'approved', emailVerified: true });
    expect(await Employee.find()).toMatchObject([{ _id: employee._id, userId: user._id, name: 'Kim', role: 'Manager' }]);
    expect(await Invitation.countDocuments()).toBe(0);
  });
  it('creates a missing employee record with the invited role, the same way for Google', async () => {
    await invite();
    const opened = await openInvitation('invite-token', email);
    if ('problem' in opened) throw new Error(opened.problem);
    const user = await createAccount({ email, name: 'Kim', googleId: 'g1', authProvider: 'google', emailVerified: true }, opened);
    expect(await Employee.find()).toMatchObject([{ userId: user._id, role: 'Manager', organizationId: owner }]);
  });
  it('refuses a wrong, expired, claimed or non-text invitation without creating a user', async () => {
    const employee = await Employee.create({ name: 'Taken', role: 'User', email, organizationId: owner, userId: new mongoose.Types.ObjectId() });
    const invitation = await invite({ employeeId: employee._id });
    expect(await openInvitation('invite-token', 'other@example.test')).toEqual({ problem: 'email_mismatch' });
    expect((await register(post({ email, password, invitationToken: 'invite-token' }))).status).toBe(400);
    expect((await register(post({ email, password, invitationToken: { $ne: null } }))).status).toBe(400);
    await Invitation.updateOne({ _id: invitation._id }, { expiresAt: new Date(0) });
    expect(await openInvitation('invite-token', email)).toEqual({ problem: 'expired' });
    expect(await User.countDocuments()).toBe(0);
  });
  it('does not make a team member an administrator when their employee record is missing at login', async () => {
    const { default: bcrypt } = await import('bcryptjs');
    const user = await User.create({ email, password: await bcrypt.hash(password, 4), organizationId: owner, emailVerified: true });
    expect((await login(post({ email, password }))).status).toBe(200);
    expect(await Employee.findOne({ userId: user._id })).toMatchObject({ role: 'User', organizationId: owner });
  });
});
