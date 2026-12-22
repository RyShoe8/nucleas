import 'server-only';
import crypto from 'crypto';
import { aesGcmDecrypt, aesGcmEncrypt } from '@/lib/security/aesGcm';

function getKey(): Buffer {
  const explicit = process.env.AI_MODEL_SECRETS_KEY?.trim();
  if (process.env.NODE_ENV === 'production' && !explicit && !process.env.NEXTAUTH_SECRET?.trim()) {
    throw new Error('AI_MODEL_SECRETS_KEY or NEXTAUTH_SECRET is required to store model credentials.');
  }
  const secret = explicit || process.env.NEXTAUTH_SECRET;
  if (!secret) {
    throw new Error('AI_MODEL_SECRETS_KEY (or NEXTAUTH_SECRET in development) is required.');
  }
  return crypto.createHash('sha256').update(`ai-model-secrets:${secret}`).digest();
}

/** Encrypt a model API key / bearer for at-rest storage. Never log the plaintext. */
export const encryptModelSecret = (plain: string): string => aesGcmEncrypt(getKey(), plain);

export const decryptModelSecret = (encoded: string): string => aesGcmDecrypt(getKey(), encoded);

export function secretLast4(plain: string): string {
  const trimmed = plain.trim();
  if (trimmed.length <= 4) return '****';
  return trimmed.slice(-4);
}
