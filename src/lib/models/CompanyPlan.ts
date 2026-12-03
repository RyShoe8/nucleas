import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose';

/** A plan finalized at the end of a team planning meeting. Rejected plans are never stored. */
const schema = new Schema(
  {
    organizationId: { type: Schema.Types.ObjectId, required: true },
    companyId: { type: Schema.Types.ObjectId, ref: 'Client', required: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    topic: { type: String, required: true, maxlength: 6000 },
    plan: { type: String, required: true, maxlength: 40_000 },
    participants: { type: [String], default: [] },
    sessionId: { type: String },
  },
  { timestamps: true }
);
schema.index({ organizationId: 1, companyId: 1, createdAt: -1 });
type Plan = InferSchemaType<typeof schema>;
export const CompanyPlan = (mongoose.models.CompanyPlan as Model<Plan> | undefined) ?? mongoose.model<Plan>('CompanyPlan', schema);
