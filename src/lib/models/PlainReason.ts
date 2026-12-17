import mongoose, { Schema } from 'mongoose';

/**
 * A stopped listing's or failed post's reason in plain English, written once per distinct problem.
 * `source` is a hash of the recorded problem, so a new stop on the same item gets a new explanation.
 */
const schema = new Schema({
  organizationId: { type: Schema.Types.ObjectId, required: true },
  key: { type: String, required: true, maxlength: 80 },
  source: { type: String, required: true, maxlength: 64 },
  text: { type: String, required: true, maxlength: 6000 },
}, { timestamps: true });
schema.index({ organizationId: 1, key: 1, source: 1 }, { unique: true });
export const PlainReason = mongoose.models.PlainReason || mongoose.model('PlainReason', schema);
