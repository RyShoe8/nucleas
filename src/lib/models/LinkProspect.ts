import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose';
const schema = new Schema({
  organizationId: { type: Schema.Types.ObjectId, required: true }, companyId: { type: Schema.Types.ObjectId, required: true },
  domain: { type: String, required: true }, name: String, url: String, sources: [String], priority: Number,
  status: { type: String, enum: ['new', 'checked', 'unavailable', 'ineligible', 'used', 'retired'], default: 'new' },
  reason: String, checkedAt: Date, nextCheckAt: Date,
  /** Consecutive checks that could not read the page. Reset when it loads. */
  failures: { type: Number, default: 0 },
  /** Checked but not proven either way. Research leaves the site alone until this date; it is never a permanent exclusion. */
  setAsideUntil: Date, setAsideCount: { type: Number, default: 0 },
  /** Submission outcomes for this directory, used to score and retire it (see lib/jobs/directoryScore). */
  stats: { attempts: { type: Number, default: 0 }, humanNeeded: { type: Number, default: 0 }, submitted: { type: Number, default: 0 }, approved: { type: Number, default: 0 }, declined: { type: Number, default: 0 }, failed: { type: Number, default: 0 } },
  /** Set when the page was read and a reviewer confirmed this company can list there. Cleared when a later check says otherwise. */
  ready: { type: new Schema({ at: Date, evidence: String, url: String, submissionUrls: [String], allowPaid: Boolean }, { _id: false }), default: undefined },
  relevance: Number, score: Number,
  lastAttemptAt: Date, challengedAt: Date, skipUntil: Date, retiredAt: Date,
}, { timestamps: true });
schema.index({ organizationId: 1, companyId: 1, domain: 1 }, { unique: true });
schema.index({ organizationId: 1, domain: 1 });
export type LinkProspectDoc = InferSchemaType<typeof schema>;
export const LinkProspect: Model<LinkProspectDoc> = (mongoose.models.LinkProspect as Model<LinkProspectDoc> | undefined) ?? mongoose.model('LinkProspect', schema);
