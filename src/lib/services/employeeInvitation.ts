import { IInvitation } from '@/lib/models/Invitation';
import Organization from '@/lib/models/Organization';
import { IEmployee } from '@/lib/models/Employee';
import { IUser } from '@/lib/models/User';
import { getInvitationLink } from '@/lib/utils/invitation';
import { formatBrevoError, sendInvitationEmail } from '@/lib/services/email';

export interface EmailSendResult {
  emailSent: boolean;
  emailError?: string;
}

/**
 * Send the invitation email for an existing invitation record.
 */
export async function sendEmployeeInvitationEmail(params: {
  invitation: IInvitation;
  employee: IEmployee;
  inviterUser: IUser;
}): Promise<EmailSendResult> {
  const { invitation, employee, inviterUser } = params;

  if (!employee.email) {
    return { emailSent: false, emailError: 'Employee has no email address' };
  }

  try {
    const organization = await Organization.findOne({ userId: inviterUser.organizationId });
    const organizationName = organization?.name || 'the organization';
    const invitationLink = getInvitationLink(invitation.token);

    await sendInvitationEmail({
      recipientEmail: employee.email.toLowerCase(),
      recipientName: employee.name,
      inviterName: inviterUser.name || inviterUser.email,
      organizationName,
      invitationLink,
      role: invitation.role,
      expiresInDays: 7,
    });

    return { emailSent: true };
  } catch (error: unknown) {
    return { emailSent: false, emailError: formatBrevoError(error) };
  }
}

