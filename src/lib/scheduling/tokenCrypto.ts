import crypto from 'crypto';
import { aesGcmDecrypt } from '@/lib/security/aesGcm';

function getKey(): Buffer {
  const explicitSecret = process.env.CALENDAR_TOKEN_ENCRYPTION_KEY;
  if (process.env.NODE_ENV === 'production' && !explicitSecret) {
    throw new Error('CALENDAR_TOKEN_ENCRYPTION_KEY is required in production');
  }
  // Dev fallback: derive from existing secrets only — never a hardcoded literal.
  const secret = explicitSecret || process.env.GOOGLE_CLIENT_SECRET || process.env.NEXTAUTH_SECRET;
  if (!secret) {
    throw new Error(
      'CALENDAR_TOKEN_ENCRYPTION_KEY (or GOOGLE_CLIENT_SECRET / NEXTAUTH_SECRET in development) is required'
    );
  }
  return crypto.createHash('sha256').update(secret).digest();
}

export const decryptToken = (encoded: string): string => aesGcmDecrypt(getKey(), encoded);
