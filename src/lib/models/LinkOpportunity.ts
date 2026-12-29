import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose';

export const LINK_OPPORTUNITY_STATUSES = [
  'recommended',
  'saved',
  'approved',
  'rejected',
  'submitted',
  'live',
  'submission_rejected',
  'removed',
  'expired',
  'nonexistent',
] as const;
export type LinkOpportunityStatus = (typeof LINK_OPPORTUNITY_STATUSES)[number];

const submissionSchema = new Schema({
  state: { type: String, enum: ['queued', 'submitting', 'manual', 'needs_human', 'uncertain', 'submitted'], required: true },
  attemptId: String,
  writeState: { type:String, enum:['preparing','possible','confirmed','unsent'] },
  inputDigest:String,
  executor:{type:String,enum:['worker','local']},
  lastAction:String,
  revision:Number,
  dispatchAt:Date,
  observerSession: String,
  key: String,
  automatic: Boolean,
  requestedAt: Date,
  /** Pacing: the bot will not start this attempt before this time. */
  notBefore: Date,
  startedAt: Date,
  finishedAt: Date,
  /** Nucleas gave up on this directory and moved to others, so nobody is asked to finish it. */
  movedOn: Boolean,
  message: { type: String, maxlength: 1000 },
  requestedBy: Schema.Types.ObjectId,
  contact: { type: new Schema({ email: String, inboxId: String, inboxKind: { type: String, enum: ['mail', 'watch'] } }, { _id: false }), default: undefined },
  receipt: Schema.Types.Mixed,
}, { _id: false });

const historySchema = new Schema(
  {
    at: { type: Date, required: true },
    status: { type: String, enum: LINK_OPPORTUNITY_STATUSES, required: true },
    userId: { type: Schema.Types.ObjectId },
    note: { type: String, maxlength: 1000 },
    verification: { type: String, enum: ['found', 'not_found', 'unavailable'] },
    submission: { type: submissionSchema, default: undefined },
  },
  { _id: false }
);

const linkOpportunitySchema = new Schema(
  {
    organizationId: { type: Schema.Types.ObjectId, required: true },
    companyId: { type: Schema.Types.ObjectId, required: true },
    projectId: { type: Schema.Types.ObjectId, ref: 'Project' },
    jobId: { type: Schema.Types.ObjectId, ref: 'Job', required: true },
    runId: { type: Schema.Types.ObjectId, ref: 'JobRun', required: true },
    fingerprint: { type: String, required: true, maxlength: 64 },
    opportunityUrl: { type: String, required: true, maxlength: 4000 },
    targetUrl: { type: String, maxlength: 4000 },
    liveLinkUrl: { type: String, maxlength: 4000 },
    status: { type: String, enum: LINK_OPPORTUNITY_STATUSES, required: true, default: 'recommended' },
    values: { type: Schema.Types.Mixed, required: true },
    sources: { type: [String], default: [] },
    note: { type: String, maxlength: 1000 },
    submittedAt: { type: Date },
    dismissedAt: Date,
    dismissedByUserId: Schema.Types.ObjectId,
    lastVerifiedAt: { type: Date },
    nextVerificationAt: { type: Date },
    verificationMessage: { type: String, maxlength: 500 },
    indexedAt: Date,
    submission: { type: submissionSchema, default: undefined },
    history: { type: [historySchema], default: [] },
  },
  { timestamps: true }
);

linkOpportunitySchema.index({ jobId: 1, fingerprint: 1 }, { unique: true });
linkOpportunitySchema.index({ organizationId: 1, companyId: 1, updatedAt: -1 });
linkOpportunitySchema.index({ status: 1, nextVerificationAt: 1 });
linkOpportunitySchema.index({ 'submission.state': 1, 'submission.requestedAt': 1 });
// One destination/target attempt across this company's jobs; keep the key after uncertain writes.
linkOpportunitySchema.index({ organizationId: 1, companyId: 1, 'submission.key': 1 }, { unique: true, partialFilterExpression: { 'submission.key': { $type: 'string' } } });

export type LinkOpportunityDoc = InferSchemaType<typeof linkOpportunitySchema>;
export const LinkOpportunity: Model<LinkOpportunityDoc> =
  (mongoose.models.LinkOpportunity as Model<LinkOpportunityDoc> | undefined) ??
  mongoose.model<LinkOpportunityDoc>('LinkOpportunity', linkOpportunitySchema);
