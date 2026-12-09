import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose';

/**
 * Game integrator settings per company (one website), and a ledger of the runs
 * Nucleas made for it. The site keeps the run queue; this keeps what Nucleas
 * spent and why, so spend shows up next to every other job.
 */
const scope = { organizationId: { type: Schema.Types.ObjectId, required: true }, companyId: { type: Schema.Types.ObjectId, required: true } };
const settingsSchema = new Schema({
  ...scope,
  enabled: { type: Boolean, default: false },
  /** Who turned it on: model calls are made on their behalf. */
  userId: { type: String, required: true },
  /** The site's HTTPS origin, frozen when it was turned on. */
  origin: { type: String, required: true },
  /** Per-run model spend cap in micros ($5 by default). */
  capMicros: { type: Number, default: 5_000_000, min: 100_000, max: 20_000_000 },
  lockedUntil: { type: Date, default: null },
  lastCheckedAt: { type: Date, default: null },
}, { timestamps: true });
settingsSchema.index({ organizationId: 1, companyId: 1 }, { unique: true });

const runSchema = new Schema({
  ...scope,
  remoteRunId: { type: String, required: true },
  slug: { type: String, default: null },
  outcome: { type: String, enum: ['done', 'failed'], required: true },
  costMicros: { type: Number, default: 0 },
  summary: { type: String, default: '', maxlength: 4000 },
  error: { type: String, default: null },
  startedAt: { type: Date, required: true },
  finishedAt: { type: Date, required: true },
}, { timestamps: true });
runSchema.index({ organizationId: 1, companyId: 1, createdAt: -1 });

type Settings = InferSchemaType<typeof settingsSchema>;
type Run = InferSchemaType<typeof runSchema>;
export const GameIntegratorSettings: Model<Settings> = (mongoose.models.GameIntegratorSettings as Model<Settings>) || mongoose.model('GameIntegratorSettings', settingsSchema);
export const GameIntegratorRun: Model<Run> = (mongoose.models.GameIntegratorRun as Model<Run>) || mongoose.model('GameIntegratorRun', runSchema);
