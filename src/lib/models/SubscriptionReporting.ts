import { Schema, type InferSchemaType } from 'mongoose';
import { modelFor } from '@/lib/models/modelFor';
import { SUBSCRIPTION_NUMBERS } from '@/lib/metrics/subscriptionContract';

/** Daily subscription totals. `product` and `plan` are '' on the totals they roll up to. No customer data. */
const dailySchema = new Schema(
  {
    organizationId: { type: Schema.Types.ObjectId, required: true },
    companyId: { type: Schema.Types.ObjectId, ref: 'Client', required: true },
    /** YYYY-MM-DD (UTC). */
    date: { type: String, required: true },
    product: { type: String, default: '' },
    plan: { type: String, default: '' },
    ...Object.fromEntries(SUBSCRIPTION_NUMBERS.map((key) => [key, { type: Number, default: 0 }])),
    /** The sync that last confirmed this row; rows a newer sync of the same days does not confirm are removed. */
    revision: { type: String, required: true },
  },
  { timestamps: false }
);
dailySchema.index({ companyId: 1, date: 1, product: 1, plan: 1 }, { unique: true });

/** What the connected source said about itself at its last successful sync. */
const sourceSchema = new Schema(
  {
    organizationId: { type: Schema.Types.ObjectId, required: true },
    companyId: { type: Schema.Types.ObjectId, ref: 'Client', required: true, unique: true },
    sourceId: { type: String, required: true },
    name: { type: String, required: true },
    currency: { type: String, required: true },
    products: { type: Schema.Types.Mixed, default: [] },
    plans: { type: Schema.Types.Mixed, default: [] },
    current: { type: Schema.Types.Mixed, default: {} },
    warnings: { type: [String], default: [] },
    coverageFrom: { type: String, required: true },
    coverageTo: { type: String, required: true },
    syncedAt: { type: Date, required: true },
    /** Last time the whole recent history was read again, not just the last days. */
    reconciledAt: { type: Date, required: true },
  },
  { timestamps: true }
);

export const SubscriptionDaily = modelFor<InferSchemaType<typeof dailySchema>>('SubscriptionDaily', dailySchema);
export const SubscriptionSource = modelFor<InferSchemaType<typeof sourceSchema>>('SubscriptionSource', sourceSchema);
