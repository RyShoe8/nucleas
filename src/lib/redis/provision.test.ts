import { constants, createDecipheriv, generateKeyPairSync, privateDecrypt } from 'node:crypto';
import { expect, it } from 'vitest';
import { authenticatedProvision, encryptWorkerConfiguration, provisioningSignature, workerConfiguration } from './provision';
it('binds provisioning authentication to action, timestamp, recipient and acknowledgement digest', () => {
  const now = 1800000000000, time = String(now), secret = 'worker-secret';
  const sig = provisioningSignature(secret, 'pinned', 'issue', time);
  expect(authenticatedProvision(secret, 'pinned', 'issue', time, sig, '', now)).toBe(true);
  for (const [id, action, digest] of [['other', 'issue', ''], ['pinned', 'ack', ''], ['pinned', 'issue', 'changed']]) expect(authenticatedProvision(secret, id, action, time, sig, digest, now)).toBe(false);
  expect(authenticatedProvision(secret, 'pinned', 'issue', time, sig, '', now + 300001)).toBe(false);
  expect(authenticatedProvision('wrong', 'pinned', 'issue', time, sig, '', now)).toBe(false);
});
it('exports only worker settings and encrypts them for the pinned recipient', () => {
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048, publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } });
  const config = workerConfiguration({ MONGODB_URI: 'private-database', REDIS_URL: 'private-redis', UNRELATED_SECRET: 'do-not-export', GITHUB_APP_PRIVATE_KEY: 'multiline\nkey' });
  expect(config).not.toHaveProperty('UNRELATED_SECRET'); expect(config.NUCLEAS_REDIS_URL).toBe('private-redis');
  const envelope = encryptWorkerConfiguration(config, publicKey, 'recipient');
  expect(JSON.stringify(envelope)).not.toContain('private-database');
  const key = privateDecrypt({ key: privateKey, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' }, Buffer.from(envelope.wrappedKey, 'base64'));
  const cipher = createDecipheriv('aes-256-gcm', key, Buffer.from(envelope.iv, 'base64')); cipher.setAAD(Buffer.from('recipient')); cipher.setAuthTag(Buffer.from(envelope.tag, 'base64'));
  expect(JSON.parse(Buffer.concat([cipher.update(Buffer.from(envelope.ciphertext, 'base64')), cipher.final()]).toString())).toEqual(config);
});
