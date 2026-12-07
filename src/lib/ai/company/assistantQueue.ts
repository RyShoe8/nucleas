import 'server-only';
import mongoose, { Schema, type Model, type InferSchemaType } from 'mongoose';
import { randomUUID } from 'node:crypto';
import { askAssistant } from './companyAssistant';
import { loadCompanyViewer, type CompanyViewer } from '@/lib/companies/companyProfile';
import { redisClient, redisPrefix } from '@/lib/redis/client';

type Input = Omit<Parameters<typeof askAssistant>[1], 'signal' | 'onProgress'>;
const schema = new Schema({
  organizationId: { type: String, required: true }, userId: { type: String, required: true },
  requestId: { type: String, required: true }, input: { type: Schema.Types.Mixed, required: true },
  status: { type: String, enum: ['queued', 'running', 'completed', 'failed'], default: 'queued' },
  progress: String, token: String, heartbeatAt: Date, result: Schema.Types.Mixed, error: String,
}, { timestamps: true });
schema.index({ organizationId: 1, userId: 1, requestId: 1 }, { unique: true });
schema.index({ status: 1, createdAt: 1 });
export const AssistantRequest = (mongoose.models.AssistantRequest as Model<InferSchemaType<typeof schema>> | undefined) ?? mongoose.model('AssistantRequest', schema);
export const assistantReadyKey = () => `${redisPrefix()}:worker:assistant-ready`;
const scope = (viewer: CompanyViewer) => ({ organizationId: String(viewer.organizationId), userId: String(viewer.userId) });

export async function enqueueAssistant(viewer: CompanyViewer, input: Input, requestId: string) {
  const filter = { ...scope(viewer), requestId };
  const previous = await AssistantRequest.findOne(filter).lean();
  if (previous) return String(previous._id);
  const redis = await redisClient();
  if (!redis || !await redis.get(assistantReadyKey()).catch(() => null)) throw Error('The background assistant worker is unavailable. Your request has not started.');
  const row = await AssistantRequest.findOneAndUpdate(filter, { $setOnInsert: { ...filter, input, status: 'queued', progress: 'Waiting for the assistant worker…' } }, { upsert: true, new: true });
  return String(row!._id);
}
export async function assistantRequest(viewer: CompanyViewer, id: string) {
  if (!/^[a-f\d]{24}$/i.test(id)) return null;
  return AssistantRequest.findOne({ ...scope(viewer), _id: id }).select('status progress result error createdAt').lean();
}

/** One execution per persisted request. A lost process is never automatically replayed across possible side effects. */
export async function processAssistantRequest() {
  await AssistantRequest.updateMany({ status: 'running', heartbeatAt: { $lt: new Date(Date.now() - 120_000) } },
    { $set: { status: 'failed', error: 'The assistant worker was interrupted. Check saved work before retrying; no automatic replay was attempted.' } });
  const token = randomUUID();
  const row = await AssistantRequest.findOneAndUpdate({ status: 'queued' }, { $set: { status: 'running', token, heartbeatAt: new Date(), progress: 'Preparing context…' } }, { sort: { createdAt: 1 }, new: true });
  if (!row) return;
  const fence = { _id: row._id, token, status: 'running' };
  const controller = new AbortController();
  let progress = 'Preparing context…';
  let writing = false;
  const heartbeat = setInterval(() => {
    if (writing) return;
    writing = true;
    void AssistantRequest.updateOne(fence, { $set: { heartbeatAt: new Date(), progress } })
      .then(r => { if (!r.matchedCount) controller.abort(); }).catch(() => controller.abort()).finally(() => { writing = false; });
  }, 10_000);
  try {
    const viewer = await loadCompanyViewer(row.userId);
    if (!viewer || String(viewer.organizationId) !== row.organizationId) throw Error('Access to this organization is no longer available.');
    const result = await askAssistant(viewer, { ...row.input as Input, signal: controller.signal, onProgress: text => { progress = text.slice(0, 300); } });
    await AssistantRequest.updateOne(fence, { $set: result.ok ? { status: 'completed', result: result.reply } : { status: 'failed', error: result.error } });
  } catch {
    await AssistantRequest.updateOne(fence, { $set: { status: 'failed', error: 'The assistant could not finish. Inspect saved work and provider availability before retrying.' } });
  } finally { clearInterval(heartbeat); }
}
