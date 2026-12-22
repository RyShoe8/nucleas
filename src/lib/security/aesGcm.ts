import crypto from 'crypto';

/** AES-256-GCM as every stored secret uses it: base64url of a 12-byte iv, a 16-byte tag, then the ciphertext. Callers derive their own key. */
export function aesGcmEncrypt(key: Buffer, plain: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const body = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64url');
}

export function aesGcmDecrypt(key: Buffer, encoded: string): string {
  const raw = Buffer.from(encoded, 'base64url');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, raw.subarray(0, 12));
  decipher.setAuthTag(raw.subarray(12, 28));
  return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8');
}
