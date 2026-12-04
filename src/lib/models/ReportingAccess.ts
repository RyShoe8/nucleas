import mongoose, { Schema, type InferSchemaType } from 'mongoose';

const schema = new Schema({
  organizationId: { type: Schema.Types.ObjectId, required: true },
  companyId: { type: Schema.Types.ObjectId, required: true },
  site: { type: String, required: true },
  tokenHash: { type: String, required: true, unique: true, select: false },
  prefix: { type: String, required: true },
  createdBy: { type: Schema.Types.ObjectId, required: true },
  expiresAt: { type: Date, required: true },
  revokedAt: Date,
}, { timestamps: true });
schema.index({ organizationId: 1, companyId: 1 });
export default (mongoose.models.ReportingAccess as mongoose.Model<InferSchemaType<typeof schema>> | undefined)
  ?? mongoose.model('ReportingAccess', schema);
