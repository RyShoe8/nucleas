// Run on the VPS only. Reads its existing execution token; plaintext never leaves this process/file.
const fs = require('node:fs');
const crypto = require('node:crypto');
const pin = require('../../src/lib/redis/provision-pin.json');
const endpoint = 'https://nucleas.app/api/internal/research-worker/provision';
async function request(action, digest = '') {
  const time = String(Date.now()), secret = process.env.NUCLEAS_EXECUTION_WORKER_TOKEN?.trim();
  if (!secret) throw Error('Existing execution-worker credential missing');
  const signature = crypto.createHmac('sha256', secret).update(['nucleas-research-provision-v1', pin.id, action, time, digest].join('\n')).digest('hex');
  const response = await fetch(endpoint, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(30_000), headers: { 'Content-Type': 'application/json', 'x-provision-time': time, 'x-provision-signature': signature }, body: JSON.stringify({ action, digest }) });
  if (!response.ok) {
    if (response.status === 503) { const body = await response.json(); console.error('Missing setting names:', (body.missing ?? []).filter(v => /^[A-Z_]+$/.test(v)).join(', ')); }
    throw Error(`Provisioning endpoint returned ${response.status}`);
  }
  return response.json();
}
async function main() {
  const { envelope, digest } = await request('issue');
  if (envelope.id !== pin.id || crypto.createHash('sha256').update(JSON.stringify(envelope)).digest('hex') !== digest) throw Error('Invalid configuration envelope');
  const key = crypto.privateDecrypt({ key: fs.readFileSync('/bootstrap/research-bootstrap.key'), oaepHash: 'sha256', padding: crypto.constants.RSA_PKCS1_OAEP_PADDING }, Buffer.from(envelope.wrappedKey, 'base64'));
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(envelope.iv, 'base64'));
  decipher.setAAD(Buffer.from(pin.id)); decipher.setAuthTag(Buffer.from(envelope.tag, 'base64'));
  const config = JSON.parse(Buffer.concat([decipher.update(Buffer.from(envelope.ciphertext, 'base64')), decipher.final()]).toString());
  const required = ['NUCLEAS_REDIS_URL', 'MONGODB_URI', 'CRON_SECRET', 'NEXTAUTH_SECRET'];
  if (required.some(k => typeof config[k] !== 'string' || !config[k].trim())) throw Error('Incomplete configuration');
  const target = '/bootstrap/research-worker.json', contents = JSON.stringify(config);
  if (fs.existsSync(target) && fs.readFileSync(target, 'utf8') !== contents) throw Error('Refusing to replace an existing different configuration');
  if (!fs.existsSync(target)) {
    const temporary = `${target}.tmp`;
    fs.writeFileSync(temporary, contents, { mode: 0o600, flag: 'wx' });
    fs.chownSync(temporary, 1000, 1000); fs.renameSync(temporary, target);
  }
  await request('ack', digest);
  console.log(JSON.stringify({ configured: true, grantConsumed: true, settingNames: Object.keys(config) }));
}
main().catch(error => { console.error(error.message?.startsWith('Provisioning endpoint') ? error.message : 'Secure provisioning failed; no secret values logged.'); process.exit(1); });
