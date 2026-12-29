import { TEAM_ROLES } from '@/lib/companies/teamRoles';
import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose';

/**
 * A job: non-code work for one company, designed by Nucleas, run once or on a schedule.
 *   designing → needs_answers ⇄ designing → proposed → testing (dry run) → ready → active
 *   → paused / done; rejected and archived close it.
 * Whether finished runs need review or complete automatically is fixed when the job is approved.
 */
export const JOB_STATUSES = ['designing', 'needs_answers', 'proposed', 'testing', 'ready', 'active', 'paused', 'done', 'rejected', 'archived', 'failed'] as const;
export type JobStatus = (typeof JOB_STATUSES)[number];

const eventSchema = new Schema(
  { at: { type: Date, required: true }, userId: { type: Schema.Types.ObjectId }, action: { type: String, required: true, maxlength: 40 }, note: { type: String, maxlength: 500 } },
  { _id: false }
);

const jobSchema = new Schema(
  {
    organizationId: { type: Schema.Types.ObjectId, required: true },
    companyId: { type: Schema.Types.ObjectId, ref: 'Client', required: true },
    /** Durable company specialist; older jobs resolve from their field without changing schedules. */
    teamRole: { type: String, enum: TEAM_ROLES },
    assignedMemberId: { type: Schema.Types.ObjectId },
    workAgreement: { type: Schema.Types.Mixed },
    sourceTurnId: { type: Schema.Types.ObjectId, index: true },
    responsibilityId: { type: Schema.Types.ObjectId, ref: 'WorkResponsibility' },
    targetKey: { type: String, maxlength: 100 },
    /** The exchange between team members as it happens: who asked whom, what an intern read, the facts used, the answer. Newest last. */
    teamLog: { type: [new Schema({ at: Date, kind: String, from: String, to: String, text: { type: String, maxlength: 2400 }, facts: { type: [String], default: undefined }, sources: { type: [String], default: undefined } }, { _id: false })], default: undefined },
    /** What teammates advised when the owner asked them; asked once and reused by every run. */
    teamAdvice: { at: { type: Date }, items: { type: [new Schema({ member: String, question: { type: String, maxlength: 400 }, advice: { type: String, maxlength: 2000 }, model: String, research: { type: String, maxlength: 3000 }, researchModel: String, sources: { type: [String], default: undefined } }, { _id: false })], default: undefined } },
    /** Project whose property/strategy this first-party skill operates on. */
    projectId: { type: Schema.Types.ObjectId, ref: 'Project' },
    createdByUserId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    status: { type: String, enum: JOB_STATUSES, required: true, default: 'designing' },
    /** What was asked for, in the person's words. */
    request: { type: String, required: true, maxlength: 9000 },
    /** What Nucleas understood and the person confirmed before designing: { kind, summary, brief, needs }. */
    understanding: { type: Schema.Types.Mixed },
    /** The one approval given with the request. A plan that stays inside it starts without asking again; used once. */
    approvedUpFront: { type: new Schema({ userId: { type: Schema.Types.ObjectId, required: true }, at: { type: Date, required: true }, completion: { type: String, enum: ['review', 'automatic'], required: true } }, { _id: false }), default: undefined },
    /** The design (see jobDesignSchema); absent until the designer has run. */
    design: { type: Schema.Types.Mixed },
    /** Publishing jobs only: source, channels with auto/manual, examples and who is notified (see publishingConfigSchema). */
    publishing: { type: Schema.Types.Mixed },
    /** The person's answers to the designer's questions: question id → { option?, text? }. */
    answers: { type: Schema.Types.Mixed, default: {} },
    /** Review each run's result, or complete automatically when every check passes. */
    completion: { type: String, enum: ['review', 'automatic'] },
    submissionContact: { type: new Schema({ email:{type:String,required:true,maxlength:320}, inboxKind:{type:String,enum:['mail','watch'],required:true}, inboxId:{type:String,required:true} },{_id:false}),default:undefined },
    linkBuilding: { type: new Schema({
      submission: { type: String, enum: ['manual', 'automatic'], default: 'manual' },
      listings: { type: String, enum: ['free_only', 'include_paid'], default: 'free_only' },
      /** needed: a person only for real human checks; before_submit: also stop for a check before each final send. */
      review: { type: String, enum: ['needed', 'before_submit'], default: 'needed' },
      enabledAt: Date,
    }, { _id: false }), default: undefined },
    level: { type: String, enum: ['free', 'low', 'medium', 'high'] },
    /** Hard cap on AI spend per calendar month (micro-USD). */
    monthlyBudgetMicros: { type: Number, default: 2_000_000 },
    planningCheckpoint: { type: new Schema({ key: String, draft: String, savedAt: Date }, { _id: false }), select: false, default: undefined },
    planningRetries: { type: Number, min: 0, max: 3 },
    planningBudgetWait: { type: new Schema({ requiredMicros: Number, checkAt: Date, reason: { type: String, enum: ['budget', 'capacity'] } }, { _id: false }), default: undefined },
    designCostMicros: { type: Number, default: 0 },
    lastRunAt: { type: Date },
    /** When the whole job completed; separate from later edits to its history. */
    completedAt: { type: Date },
    /** Exact next scheduled run; claimed atomically by the jobs cron. */
    nextRunAt: { type: Date },
    /** The stock of checked leads this job draws from (see lib/jobs/leadStock). waitingSince: a scheduled run is holding for one. */
    leadStock: { type: new Schema({ checkedAt: Date, claimedAt: Date, ready: Number, unchecked: Number, waitingSince: Date, exhaustedAt: Date }, { _id: false }), default: undefined },
    error: { type: String, maxlength: 1000 },
    events: { type: [eventSchema], default: [] },
  },
  { timestamps: true }
);
jobSchema.index({ organizationId: 1, status: 1, updatedAt: -1 });
jobSchema.index({ organizationId: 1, companyId: 1, createdAt: -1 });
jobSchema.index({ status: 1, nextRunAt: 1 });
jobSchema.index({ 'planningBudgetWait.checkAt': 1 }, { sparse: true });

export type JobDoc = InferSchemaType<typeof jobSchema>;
export const Job: Model<JobDoc> = (mongoose.models.Job as Model<JobDoc> | undefined) ?? mongoose.model<JobDoc>('Job', jobSchema);

export const JOB_RUN_STATUSES = ['running', 'needs_review', 'completed', 'rejected', 'failed'] as const;
export type JobRunStatus = (typeof JOB_RUN_STATUSES)[number];

export const JOB_RUN_PROGRESS_STAGES = ['preparing', 'researching', 'validating', 'reviewing', 'saving', 'complete'] as const;
export type JobRunProgressStage = (typeof JOB_RUN_PROGRESS_STAGES)[number];

const runProgressSchema = new Schema(
  {
    stage: { type: String, enum: JOB_RUN_PROGRESS_STAGES, required: true },
    label: { type: String, required: true, maxlength: 300 },
    /** Milestone progress, not a time estimate. Long AI/tool stages may take most of the runtime. */
    percent: { type: Number, required: true, min: 0, max: 100 },
    updatedAt: { type: Date, required: true },
  },
  { _id: false }
);

const runSchema = new Schema(
  {
    organizationId: { type: Schema.Types.ObjectId, required: true },
    jobId: { type: Schema.Types.ObjectId, ref: 'Job', required: true },
    companyId: { type: Schema.Types.ObjectId, required: true },
    /** External long-running work represented by this run, when applicable. */
    propertyOverviewId: { type: Schema.Types.ObjectId, ref: 'PropertyOverview' },
    /** A dry run never applies anything; it shows what a real run would produce. */
    dryRun: { type: Boolean, default: false },
    /** What started the run. Older runs have none. */
    trigger: { type: String, enum: ['scheduled', 'manual'] },
    status: { type: String, enum: JOB_RUN_STATUSES, required: true, default: 'running' },
    startedAt: { type: Date, required: true },
    /** Monotonic execution attempt. Reconciliation increments this when an expired lease is reclaimed. */
    attempt: { type: Number, required: true, default: 1, min: 1 },
    /** Current executor identity and liveness. These are infrastructure state, not user progress. */
    leaseOwner: { type: String, maxlength: 160 },
    leaseExpiresAt: { type: Date },
    heartbeatAt: { type: Date },
    executionStartedAt: { type: Date },
    finishedAt: { type: Date },
    /** Set while this run holds or wants the one research slot; only one such run executes at a time. */
    queueSlot: { type: Boolean },
    /** When this run started waiting for that slot. Unset once it is executing. */
    queuedAt: { type: Date },
    /** Live progress lines, newest last. */
    progress: { type: [String], default: [] },
    /** Persisted milestone shown after reloads and across clients. */
    progressState: { type: runProgressSchema },
    output: { type: Schema.Types.Mixed },
    editorRevision: { type: Number, min: 0, default: 0 },
    editHistory: { type: [Schema.Types.Mixed], default: [] },
    quality: { type: Schema.Types.Mixed },
    /** Deterministic check problems and the reviewer's notes. */
    issues: { type: Schema.Types.Mixed, default: [] },
    review: { verdict: { type: String, enum: ['pass', 'fail'] }, notes: String, model: String },
    models: { type: [String], default: [] },
    /** Every model call in order with why it was chosen and what it cost (null cost = unknown price). */
    researchProgress: { type: new Schema({ discovered: Number, opened: Number, recalled: Number, needsCheck: Number, verified: Number, searchDown: Boolean }, { _id: false }) },
    blocker: String,
    linkResultPending: Boolean,
    researchCheckpoint: Schema.Types.Mixed,
    deferredReview: { type: new Schema({
      reason: {type:String,enum:['budget','capacity']}, retries:Number, nextAt:Date, savedAt:Date
    },{_id:false}),default:undefined },
    /** Finished research whose answer could not be read yet. A retry formats this instead of researching again. */
    researchDraft: { type: new Schema({ key: String, text: String, model: String, reused: Boolean }, { _id: false }), default: undefined },
    outcomeKind: { type: String, enum: ['research_progress'] },
    verificationKey: String,
    researchSkill: String,
    researchFamily: String,
    modelPath: { type: Schema.Types.Mixed, default: [] },
    costUnknown: { type: Boolean, default: false },
    costMicros: { type: Number, default: 0 },
    decidedByUserId: { type: Schema.Types.ObjectId },
    decisionNote: { type: String, maxlength: 500 },
    error: { type: String, maxlength: 8000 },
    /** The stop reason rewritten in plain English for people, made once when someone first views the failed run. */
    plainReason: { type: String, maxlength: 6000 },
  },
  { timestamps: true }
);
runSchema.index({ status:1,queuedAt:1 },{partialFilterExpression:{queuedAt:{$exists:true}}});
runSchema.index({ updatedAt: 1 }, { partialFilterExpression: { linkResultPending: true }, name: 'pending_link_projection' });
runSchema.index({ organizationId: 1, researchSkill: 1, finishedAt: -1 }, { partialFilterExpression: { researchSkill: { $exists: true } } });
runSchema.index({ jobId: 1, createdAt: -1 });
runSchema.index({ organizationId: 1, status: 1, updatedAt: -1 });
runSchema.index({ status: 1, leaseExpiresAt: 1 });
// AI Spend's by-job view reads a month of runs for the whole organization.
runSchema.index({ organizationId: 1, createdAt: -1 });

export type JobRunDoc = InferSchemaType<typeof runSchema>;
export const JobRun: Model<JobRunDoc> = (mongoose.models.JobRun as Model<JobRunDoc> | undefined) ?? mongoose.model<JobRunDoc>('JobRun', runSchema);
