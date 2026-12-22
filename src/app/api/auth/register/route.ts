import { NextRequest, NextResponse } from 'next/server';
import bcrypt from 'bcryptjs';
import connectDB from '@/lib/db/mongodb';
import User from '@/lib/models/User';
import Employee from '@/lib/models/Employee';
import { createAccount, openInvitation, type InvitationProblem } from '@/lib/auth/createAccount';
import { createSession } from '@/lib/auth/session';
import { enforceRateLimit, rateLimitKey } from '@/lib/security/rateLimit';
import { isValidEmail } from '@/lib/utils/security';
import { validatePasswordStrength } from '@/lib/auth/passwordPolicy';
import {
  getEmailVerificationExpiresAt,
  getEmailVerificationLink,
  hashEmailVerificationToken,
} from '@/lib/auth/emailVerification';
import { randomToken } from '@/lib/security/randomToken';
import { sendVerificationEmail } from '@/lib/services/email';
import { RECAPTCHA_ACTIONS } from '@/lib/recaptcha/actions';
import { recaptchaFailureResponse, verifyRecaptchaToken } from '@/lib/recaptcha/verifyRecaptcha';

const INVITATION_ERROR: Record<InvitationProblem, string> = {
  invalid: 'Invalid or expired invitation token',
  expired: 'Invitation has expired',
  email_mismatch: 'Email does not match the invitation',
  already_accepted: 'This invitation has already been accepted',
};

export async function POST(request: NextRequest) {
  try {
    const limit = enforceRateLimit({
      key: rateLimitKey(request, 'auth-register'),
      limit: 6,
      windowMs: 60_000,
    });
    if (limit) return limit;

    const body = await request.json();

    const captcha = await verifyRecaptchaToken({
      token: body.recaptchaToken,
      expectedAction: RECAPTCHA_ACTIONS.register,
    });
    if (!captcha.ok) return recaptchaFailureResponse(captcha);

    const { email, password, name, invitationToken } = body;

    if (!email || !password) {
      return NextResponse.json({ error: 'Email and password are required' }, { status: 400 });
    }
    if (!isValidEmail(String(email))) {
      return NextResponse.json({ error: 'Invalid email address' }, { status: 400 });
    }
    const passwordError = validatePasswordStrength(String(password));
    if (passwordError) {
      return NextResponse.json({ error: passwordError }, { status: 400 });
    }

    await connectDB();

    // Check if user already exists
    const existingUser = await User.findOne({ email: email.toLowerCase() });
    if (existingUser) {
      return NextResponse.json({ error: 'User already exists' }, { status: 400 });
    }

    const opened = invitationToken ? await openInvitation(invitationToken, email) : null;
    if (opened && 'problem' in opened) {
      return NextResponse.json({ error: INVITATION_ERROR[opened.problem] }, { status: 400 });
    }

    const verificationToken = opened ? null : randomToken();
    const user = await createAccount(
      {
        email,
        name,
        password: await bcrypt.hash(password, 10),
        ...(verificationToken
          ? {
              emailVerificationTokenHash: hashEmailVerificationToken(verificationToken),
              emailVerificationExpires: getEmailVerificationExpiresAt(),
            }
          : {}),
      },
      opened
    );

    if (verificationToken) {
      try {
        await sendVerificationEmail({
          recipientEmail: user.email,
          recipientName: user.name,
          verificationLink: getEmailVerificationLink(verificationToken),
        });
      } catch (emailError) {
        console.error('Failed to send verification email:', emailError);
        await Promise.all([User.findByIdAndDelete(user._id), Employee.deleteMany({ userId: user._id })]);
        return NextResponse.json(
          { error: 'Could not send verification email. Please try again later.' },
          { status: 503 }
        );
      }

      return NextResponse.json(
        {
          needsEmailVerification: true,
          message: 'Check your email to verify your address. A platform administrator must also approve your account before you can sign in.',
          user: {
            id: user._id.toString(),
            email: user.email,
            name: user.name,
          },
        },
        { status: 201 }
      );
    }

    // Create session (invited users skip email verification)
    await createSession(user._id.toString(), user.email);

    return NextResponse.json(
      {
        message: 'Account created successfully. Welcome to the team!',
        user: {
          id: user._id.toString(),
          email: user.email,
          name: user.name,
          organizationSetupComplete: user.organizationSetupComplete,
        },
      },
      { status: 201 }
    );
  } catch {
    // Registration error
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
