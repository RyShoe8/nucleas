import { getAppBaseUrl } from '@/lib/utils/appBaseUrl';
import { sha256Hex } from '@/lib/security/sha256';

const VERIFICATION_TTL_MS = 24 * 60 * 60 * 1000;

export function hashEmailVerificationToken(token: string): string {
  return sha256Hex(token);
}

export function getEmailVerificationExpiresAt(from = new Date()): Date {
  return new Date(from.getTime() + VERIFICATION_TTL_MS);
}

export function getEmailVerificationLink(token: string, baseUrl?: string): string {
  const url = (baseUrl ?? getAppBaseUrl()).replace(/\/$/, '');
  return `${url}/api/auth/verify-email?token=${encodeURIComponent(token)}`;
}

export function isEmailVerificationPending(user: {
  emailVerified?: boolean;
  emailVerificationTokenHash?: string | null;
}): boolean {
  return user.emailVerified !== true && !!user.emailVerificationTokenHash;
}

/** Grandfather existing users who never had a verification token. */
export async function migrateLegacyEmailVerified(user: {
  emailVerified?: boolean;
  emailVerificationTokenHash?: string | null;
  save: () => Promise<unknown>;
}): Promise<void> {
  if (user.emailVerified === true) return;
  if (!user.emailVerificationTokenHash) {
    user.emailVerified = true;
    await user.save();
  }
}
