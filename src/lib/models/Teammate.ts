import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose';
import { TEAM_ROLES } from '@/lib/companies/teamRoles';

/**
 * One AI teammate per role for the whole organization. Companies no longer own teammates: each company's CompanyTeam
 * record is that teammate's brief for the company (remit, lessons, reviewers), and the company is a tag on the work.
 */
const schema = new Schema({
  organizationId: { type: Schema.Types.ObjectId, required: true, immutable: true },
  role: { type: String, enum: TEAM_ROLES, required: true, immutable: true },
  name: { type: String, required: true, trim: true, maxlength: 60 },
  /** Office character look (see the plan's look spec); empty until someone customizes it. */
  look: { type: Schema.Types.Mixed, default: undefined },
  /** Whether the teammate is shown taking breaks in the office between tasks. */
  showBreaks: { type: Boolean, default: true },
  updatedBy: { type: Schema.Types.ObjectId },
}, { timestamps: true });
schema.index({ organizationId: 1, role: 1 }, { unique: true });
export type TeammateDoc = InferSchemaType<typeof schema>;
export const Teammate: Model<TeammateDoc> = (mongoose.models.Teammate as Model<TeammateDoc> | undefined) ?? mongoose.model<TeammateDoc>('Teammate', schema);
