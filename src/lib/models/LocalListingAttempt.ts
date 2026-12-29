import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose';

// Analytics is independent of the submission lease. A blocked tab must be
// measurable without changing the listing version, claiming it or recording a send.
// The document ID is the existing one-use handoff ID. No form content or tokens.
const schema = new Schema({
  organizationId: { type: Schema.Types.ObjectId, required: true },
  opportunityId: { type: Schema.Types.ObjectId, required: true },
  startedAt: { type: Date, required: true },
  assisted: Boolean,
}, { versionKey: false });
schema.index({ organizationId: 1, startedAt: 1 });
schema.index({ startedAt: 1 }, { expireAfterSeconds: 35 * 86400 });

type LocalAttempt = InferSchemaType<typeof schema>;
export const LocalListingAttempt: Model<LocalAttempt> =
  (mongoose.models.LocalListingAttempt as Model<LocalAttempt> | undefined) ??
  mongoose.model<LocalAttempt>('LocalListingAttempt', schema);
