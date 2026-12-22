import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose';
import { runStateSchema } from '@nucleas/ai-contracts';

const scope = {
  organizationId: { type: String, required: true },
  projectId: { type: Schema.Types.ObjectId, required: true, ref: 'Project' },
};
const runSchema = new Schema({
  ...scope,
  dispatchWaitMs: Number,
  workId: Schema.Types.ObjectId, workRunId: Schema.Types.ObjectId,
  taskId: Schema.Types.ObjectId, parentRunId: Schema.Types.ObjectId,
  role: { type: String, enum: ['architect', 'worker', 'reviewer'], required: true },
  status: { type: String, enum: runStateSchema.options, default: 'queued', required: true },
  revision: { type: Number, default: 0, required: true },
  model: String, nodeId: Schema.Types.ObjectId, inputDigest: { type: String, required: true },
  funding: { type: String, enum: ['openai_daily_allowance'] },
  provider: String, modelProfileId: Schema.Types.ObjectId,
  credentialLabel: String,
  /** Actual transport receipts. Absent on historical runs; never infer them from model labels. */
  modelCalls: { type: [new Schema({ requestedModel: String, endpointHost: String, startedAt: String,
    httpStatus: Number, requestId: String, responseId: String, reportedModel: String,
    inputTokens: Number, outputTokens: Number, cacheReadTokens: Number, cacheWriteTokens: Number,
    state: { type: String, enum: ['attempted', 'transport_error', 'http_error', 'response_received', 'validated'] },
  }, { _id: false })], default: undefined },
  policyDigest: { type: String, required: true },
  createdByUserId: { type: Schema.Types.ObjectId, required: true },
  reservationHeartbeatAt: Date, startedAt: Date, completedAt: Date,
  failureCode: String, inputTokens: Number, outputTokens: Number, latencyMs: Number,
  /** Input tokens read from and written to the provider's prompt cache (already counted in inputTokens). */
  cacheReadTokens: Number, cacheWriteTokens: Number,
  costMicros: Number,
  usageCategory: String, audioSeconds: Number, billedAudioSeconds: Number, rateMicrosPerMinute: Number,
}, { timestamps: true });
runSchema.index({ organizationId: 1, projectId: 1, createdAt: -1 });
runSchema.index({ organizationId: 1, projectId: 1, createdAt: -1, _id: -1 });
runSchema.index({ organizationId: 1, status: 1, createdAt: -1, _id: -1 });
// AI Spend reads a month of runs for the whole organization.
runSchema.index({ organizationId: 1, createdAt: -1 });

const eventSchema = new Schema({
  ...scope, runId: { type: Schema.Types.ObjectId, required: true },
  sequence: { type: Number, required: true }, type: { type: String, required: true },
  summary: { type: String, required: true, maxlength: 2000 },
}, { timestamps: { createdAt: true, updatedAt: false } });
eventSchema.index({ organizationId: 1, runId: 1, sequence: 1 }, { unique: true });

const budgetSchema = new Schema({
  organizationId: { type: String, required: true },
  // One explicit scope key (org or project) and UTC accounting period per ledger.
  scopeKey: { type: String, required: true }, period: { type: String, required: true },
  limitMicros: { type: Number, required: true, min: 0 },
  spentMicros: { type: Number, default: 0, required: true, min: 0 },
  reservedMicros: { type: Number, default: 0, required: true, min: 0 },
}, { timestamps: true });
budgetSchema.index({ organizationId: 1, scopeKey: 1, period: 1 }, { unique: true });
const reservationSchema = new Schema({
  organizationId: { type: String, required: true },
  runId: { type: Schema.Types.ObjectId, required: true },
  budgetId: { type: Schema.Types.ObjectId, required: true },
  amountMicros: { type: Number, required: true, min: 0 },
  /** released: an administrator freed a stale hold whose cost was never confirmed. Not spend, and not zero cost. */
  state: { type: String, enum: ['reserved', 'settled', 'released'], default: 'reserved', required: true },
  actualMicros: Number, releasedAt: Date,
}, { timestamps: true });
reservationSchema.index({ organizationId: 1, runId: 1, budgetId: 1 }, { unique: true });

const dispatchWaiterSchema = new Schema({
  company: { type: String, required: true }, interactive: Boolean,
  queuedAt: { type: Date, required: true }, expiresAt: { type: Date, required: true },
});
dispatchWaiterSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
const dispatchLockSchema = new Schema({
  company: String,
  _id: { type: String, required: true },
  token: { type: String, required: true },
  expiresAt: { type: Date, required: true },
  /** Holder AiRun id — used to steal locks after Stop when the run is no longer live. */
  runId: { type: Schema.Types.ObjectId, ref: 'AiRun' },
});
const dispatchUsageSchema = new Schema({
  _id: { type: String, required: true },
  day: { type: String, required: true },
  attempts: { type: Number, required: true },
  lastStartedAt: { type: Date, required: true },
});

function modelFor<T>(name: string, schema: Schema<T>): Model<T> {
  return (mongoose.models[name] as Model<T> | undefined) ?? mongoose.model<T>(name, schema);
}
export const AiRun = modelFor<InferSchemaType<typeof runSchema>>('AiRun', runSchema);
export const AiRunEvent = modelFor<InferSchemaType<typeof eventSchema>>('AiRunEvent', eventSchema);
export const AiBudget = modelFor<InferSchemaType<typeof budgetSchema>>('AiBudget', budgetSchema);
export const AiBudgetReservation = modelFor<InferSchemaType<typeof reservationSchema>>('AiBudgetReservation', reservationSchema);
export const AiDispatchWaiter = modelFor<InferSchemaType<typeof dispatchWaiterSchema>>('AiDispatchWaiter', dispatchWaiterSchema);
export const AiDispatchLock = modelFor<InferSchemaType<typeof dispatchLockSchema>>('AiDispatchLock', dispatchLockSchema);
export const AiDispatchUsage = modelFor<InferSchemaType<typeof dispatchUsageSchema>>('AiDispatchUsage', dispatchUsageSchema);

const searchApiUsageSchema = new Schema({
  organizationId: { type: String, required: true },
  periodMonth: { type: String, required: true },
  braveQueries: { type: Number, default: 0, required: true, min: 0 },
  googleCseWebQueries: { type: Number, default: 0, required: true, min: 0 },
  googleCseImageQueries: { type: Number, default: 0, required: true, min: 0 },
}, { timestamps: true });
searchApiUsageSchema.index({ organizationId: 1, periodMonth: 1 }, { unique: true });

export const AiSearchApiUsage = modelFor<InferSchemaType<typeof searchApiUsageSchema>>(
  'AiSearchApiUsage',
  searchApiUsageSchema
);
