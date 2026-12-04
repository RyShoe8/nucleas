import { createHash } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import connectDB from '@/lib/db/mongodb';
import pin from '@/lib/redis/provision-pin.json';
import { authenticatedProvision, encryptWorkerConfiguration, workerConfiguration } from '@/lib/redis/provision';
import { missingWorkerConfiguration } from '../../../../../../services/research-worker/config';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 30;
const reply = (body: object, status = 200) => NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
type Envelope = ReturnType<typeof encryptWorkerConfiguration>;
type Grant = { _id: string; state: 'issued' | 'consumed'; envelope?: Envelope; digest: string; expiresAt: Date };
export async function POST(request: NextRequest) {
  if (process.env.VERCEL_ENV !== 'production' || Date.now() >= Date.parse(pin.expiresAt)) return reply({ error: 'Provisioning unavailable' }, 410);
  try {
    if (Number(request.headers.get('content-length') ?? 0) > 1024) return reply({ error: 'Invalid request' }, 400);
    const raw = await request.text(); if (raw.length > 1024) return reply({ error: 'Invalid request' }, 400);
    const body = JSON.parse(raw) as { action?: string; digest?: string };
    const action = body.action, digest = body.digest ?? '';
    if (!['issue', 'ack'].includes(action ?? '') || typeof digest !== 'string' || digest.length > 64) return reply({ error: 'Invalid request' }, 400);
    if (!authenticatedProvision(process.env.NUCLEAS_EXECUTION_WORKER_TOKEN?.trim(), pin.id, action!, request.headers.get('x-provision-time') ?? '', request.headers.get('x-provision-signature') ?? '', digest)) return reply({ error: 'Unauthorized' }, 401);
    const db = (await connectDB()).connection.db!;
    const grants = db.collection<Grant>('workerProvisioningGrants');
    if (action === 'ack') {
      const result = await grants.updateOne({ _id: pin.id, state: 'issued', digest }, { $set: { state: 'consumed' }, $unset: { envelope: '' } });
      return result.modifiedCount ? reply({ received: true }) : reply({ error: 'Grant unavailable' }, 410);
    }
    let grant = await grants.findOne({ _id: pin.id });
    if (!grant) {
      const config = workerConfiguration(process.env), missing = missingWorkerConfiguration(config);
      if (missing.length) return reply({ error: 'Worker settings missing', missing }, 503);
      const envelope = encryptWorkerConfiguration(config, pin.publicKey, pin.id);
      const record: Grant = { _id: pin.id, state: 'issued', envelope, digest: createHash('sha256').update(JSON.stringify(envelope)).digest('hex'), expiresAt: new Date(pin.expiresAt) };
      try { await grants.insertOne(record); } catch (error) { if ((error as { code?: number }).code !== 11000) throw error; }
      grant = await grants.findOne({ _id: pin.id });
    }
    if (!grant?.envelope || grant.state !== 'issued') return reply({ error: 'Grant unavailable' }, 410);
    return reply({ envelope: grant.envelope, digest: grant.digest });
  } catch { return reply({ error: 'Provisioning failed' }, 500); }
}
