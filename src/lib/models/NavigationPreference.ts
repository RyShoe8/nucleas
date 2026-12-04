import mongoose, { Schema } from 'mongoose';
const schema = new Schema({
    organizationId: { type: Schema.Types.ObjectId, required: true }, userId: { type: String, required: true }, companyId: { type: Schema.Types.ObjectId, required: true },
    phrase: { type: String, required: true, maxlength: 300 }, section: { type: String, required: true, maxlength: 60 }, metric: { type: String, maxlength: 80 },
}, { timestamps: true });
schema.index({ organizationId: 1, userId: 1, companyId: 1, phrase: 1 }, { unique: true });
export const NavigationPreference = mongoose.models.NavigationPreference || mongoose.model('NavigationPreference', schema);
