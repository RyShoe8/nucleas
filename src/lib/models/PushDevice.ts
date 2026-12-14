import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose';

/** A browser or phone that asked for Needs You push notifications. Push services forget devices; a 404/410 removes it. */
const deviceSchema = new Schema({
  organizationId: { type: Schema.Types.ObjectId, required: true, index: true },
  userId: { type: Schema.Types.ObjectId, required: true, index: true },
  endpoint: { type: String, required: true, maxlength: 1000, unique: true },
  keys: { p256dh: { type: String, required: true, maxlength: 200 }, auth: { type: String, required: true, maxlength: 100 } },
  label: { type: String, maxlength: 120, default: '' },
  /** Requests already pushed (or already waiting when the device signed up), so each request notifies once. */
  sentIds: { type: [String], default: [] },
  lastSentAt: { type: Date },
}, { timestamps: true });

/** The VAPID key pair Nucleas made for itself on first use, so push needs no outside account or setup. */
const keySchema = new Schema({ _id: { type: String }, publicKey: { type: String, required: true }, privateKey: { type: String, required: true } }, { timestamps: true });

export type PushDeviceDoc = InferSchemaType<typeof deviceSchema>;
export const PushDevice: Model<PushDeviceDoc> = mongoose.models.PushDevice || mongoose.model<PushDeviceDoc>('PushDevice', deviceSchema);
export const PushKey: Model<{ _id: string; publicKey: string; privateKey: string }> = mongoose.models.PushKey || mongoose.model('PushKey', keySchema);
