import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose';

const schema = new Schema({
  organizationId: { type: String, required: true, index: true },
  name: { type: String, required: true, maxlength: 100 },
  provider: { type: String, required: true },
  profileIds: { type: [Schema.Types.ObjectId], default: [] },
  currency: { type: String, enum: ['USD', 'CNY'], default: 'USD' },
  source: { type: String, enum: ['api', 'manual', 'unavailable'], default: 'unavailable' },
  secretCiphertext: { type: String, select: false },
  balanceMicros: { type: Number, default: null },
  checkedAt: Date,
  attemptedAt: Date,
  error: String,
  thresholdMicros: { type: Number, default: null, min: 0 },
  lowSince: Date,
  refreshUntil: Date,
}, { timestamps: true });
schema.index({ organizationId: 1, profileIds: 1 }, { unique: true, partialFilterExpression: { 'profileIds.0': { $exists: true } } });
type Account = InferSchemaType<typeof schema>;
export const ProviderBillingAccount: Model<Account> = (mongoose.models.ProviderBillingAccount as Model<Account> | undefined) ?? mongoose.model('ProviderBillingAccount', schema);
