import mongoose, { Schema, type InferSchemaType } from 'mongoose';
const schema = new Schema({
  organizationId: { type: Schema.Types.ObjectId, required: true },
  userId: { type: Schema.Types.ObjectId, required: true },
  itemId: { type: String, required: true, maxlength: 300 },
  until: { type: Date, required: true },
}, { timestamps: true });
schema.index({ organizationId: 1, userId: 1, itemId: 1 }, { unique: true });
schema.index({ until: 1 }, { expireAfterSeconds: 0 });
type Doc = InferSchemaType<typeof schema>;
export const AttentionSnooze = (mongoose.models.AttentionSnooze as mongoose.Model<Doc> | undefined) ?? mongoose.model<Doc>('AttentionSnooze', schema);
