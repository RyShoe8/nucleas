import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose';

const schema = new Schema({
    organizationId: { type: Schema.Types.ObjectId, required: true },
    companyId: { type: Schema.Types.ObjectId, required: true },
    origin: { type: String, required: true, maxlength: 500 },
    email: { type: String, required: true, maxlength: 320 },
    // A human-created account is still an account even when Nucleas never saw its password.
    passwordSealed: { type: String, select: false },
    state: { type: String, enum: ['prepared', 'registration_attempted', 'verified', 'signed_in', 'needs_attention'], default: 'prepared', required: true },
    registrationAttemptId: String,
    registrationAttemptedAt: Date,
    verifiedAt: Date,
    lastUsedAt: Date,
}, { timestamps: true });
schema.index({ organizationId: 1, companyId: 1, origin: 1, email: 1 }, { unique: true });
export type DirectoryAccountDoc = InferSchemaType<typeof schema>;
export const DirectoryAccount: Model<DirectoryAccountDoc> = (mongoose.models.DirectoryAccount as Model<DirectoryAccountDoc> | undefined) ?? mongoose.model('DirectoryAccount', schema);
