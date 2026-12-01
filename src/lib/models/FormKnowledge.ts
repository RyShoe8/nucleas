import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose';

const schema = new Schema({
    organizationId: { type: Schema.Types.ObjectId, required: true },
    origin: { type: String, required: true, maxlength: 500 },
    path: { type: String, required: true, maxlength: 2000 },
    signature: { type: String, required: true, maxlength: 64 },
    mappings: { type: Schema.Types.Mixed },
    pickers: { type: Schema.Types.Mixed },
    buttons: { type: Schema.Types.Mixed },
    failures: { type: Schema.Types.Mixed },
    verifiedSteps: { type: Number, default: 0 },
    confirmedSubmissions: { type: Number, default: 0 },
    expiresAt: { type: Date, required: true },
}, { timestamps: true });
schema.index({ organizationId: 1, origin: 1, path: 1, signature: 1 }, { unique: true });
schema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
export type FormKnowledgeDoc = InferSchemaType<typeof schema>;
export const FormKnowledge: Model<FormKnowledgeDoc> = (mongoose.models.FormKnowledge as Model<FormKnowledgeDoc> | undefined) ?? mongoose.model('FormKnowledge', schema);
