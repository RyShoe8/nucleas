import 'server-only';
import { Types } from 'mongoose';
import Employee, { type IEmployee } from '@/lib/models/Employee';
import Invitation, { type IInvitation } from '@/lib/models/Invitation';
import User, { type IUser } from '@/lib/models/User';
import { registrationApprovalForSignup } from '@/lib/auth/registrationApproval';
import { syncRegisteredUserToBrevoInBackground } from '@/lib/services/brevoContactSync';
import { escapeRegExp } from '@/lib/utils/text';

export type InvitationProblem = 'invalid' | 'expired' | 'email_mismatch' | 'already_accepted';
export type OpenInvitation = { invitation: IInvitation; employee: IEmployee | null };

/** The employee record an invitation was sent for: by its id, else the unclaimed one with that email in the organization. */
async function invitedEmployee(invitation: IInvitation, email: string): Promise<IEmployee | null> {
  const linked = invitation.employeeId ? await Employee.findById(invitation.employeeId) : null;
  return linked ?? Employee.findOne({ email: { $regex: new RegExp(`^${escapeRegExp(email)}$`, 'i') }, organizationId: invitation.organizationId, userId: { $exists: false } });
}

/** An invitation this email can accept, or why it cannot. Nothing is used up until createAccount runs. */
export async function openInvitation(token: unknown, email: string): Promise<OpenInvitation | { problem: InvitationProblem }> {
  const invitation = typeof token === 'string' ? await Invitation.findOne({ token, status: 'pending' }) : null;
  if (!invitation) return { problem: 'invalid' };
  if (new Date() > invitation.expiresAt) {
    invitation.status = 'expired';
    await invitation.save();
    return { problem: 'expired' };
  }
  if (invitation.email.toLowerCase() !== email.toLowerCase()) return { problem: 'email_mismatch' };
  const employee = await invitedEmployee(invitation, email);
  return employee?.userId ? { problem: 'already_accepted' } : { invitation, employee };
}

type NewAccount = Pick<IUser, 'email'> & Partial<Pick<IUser, 'name' | 'password' | 'googleId' | 'authProvider' | 'profilePicture' | 'emailVerified' | 'emailVerificationTokenHash' | 'emailVerificationExpires'>>;

/**
 * A new user with their employee record, however they signed up. An invited person joins the organization
 * with the role they were invited as; anyone else gets a workspace of their own, awaiting approval.
 */
export async function createAccount(details: NewAccount, invited: OpenInvitation | null): Promise<IUser> {
  const _id = new Types.ObjectId();
  const email = details.email.toLowerCase();
  const organizationId = invited?.invitation.organizationId ?? String(_id);
  const user = await User.create({
    ...details, _id, email, organizationId,
    ...(invited ? { organizationSetupComplete: true, emailVerified: true } : {}),
    registrationApproval: registrationApprovalForSignup(Boolean(invited)),
  });
  if (invited?.employee) {
    const { employee } = invited;
    employee.userId = user._id;
    employee.organizationId = organizationId;
    employee.email ||= email;
    if (details.name) employee.name = details.name;
    await employee.save();
  } else {
    await ensureEmployee(user, invited?.invitation.role);
  }
  if (invited) {
    await Invitation.findByIdAndDelete(invited.invitation._id);
    syncRegisteredUserToBrevoInBackground({ email: user.email, name: user.name, organizationId, userId: String(user._id) });
  }
  return user;
}

/** Gives a user an employee record if they have none. Only the owner of an organization becomes its administrator by default. */
export async function ensureEmployee(user: IUser, role?: IEmployee['role']): Promise<void> {
  if (await Employee.exists({ userId: user._id })) return;
  await Employee.create({
    name: user.name || user.email.split('@')[0],
    role: role ?? (String(user._id) === user.organizationId ? 'Administrator' : 'User'),
    userId: user._id,
    organizationId: user.organizationId,
    email: user.email,
  });
}
