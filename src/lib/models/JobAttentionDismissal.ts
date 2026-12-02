import mongoose, { Schema, type InferSchemaType } from 'mongoose';

// Personal acknowledgement only: never a decision on the underlying work.
const schema = new Schema({
  organizationId: { type: Schema.Types.ObjectId, required: true },
  userId: { type: Schema.Types.ObjectId, required: true },
  jobId: { type: Schema.Types.ObjectId, required: true },
  runToken: { type: String, required: true },
}, { timestamps: true });
schema.index({ organizationId: 1, userId: 1, jobId: 1 }, { unique: true });
type Doc = InferSchemaType<typeof schema>;
export const JobAttentionDismissal = (mongoose.models.JobAttentionDismissal as mongoose.Model<Doc> | undefined)
  ?? mongoose.model<Doc>('JobAttentionDismissal', schema);
