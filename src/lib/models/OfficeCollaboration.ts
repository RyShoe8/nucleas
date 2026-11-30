import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose';

// Short-lived presence, not work ownership. A closed/crashed client cannot strand an avatar.
const schema = new Schema({
    organizationId: { type: Schema.Types.ObjectId, required: true },
    userId: { type: Schema.Types.ObjectId, required: true },
    employeeId: { type: Schema.Types.ObjectId, required: true },
    companyId: { type: Schema.Types.ObjectId, required: true },
    jobId: { type: Schema.Types.ObjectId, required: true },
    sessionId: { type: String, required: true },
    virtualId: { type: String, required: true },
    title: { type: String, required: true },
    expiresAt: { type: Date, required: true },
});
schema.index({ organizationId: 1, userId: 1 }, { unique: true });
schema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
type Presence = InferSchemaType<typeof schema>;
export const OfficeCollaboration = (mongoose.models.OfficeCollaboration as Model<Presence> | undefined) ?? mongoose.model<Presence>('OfficeCollaboration', schema);
