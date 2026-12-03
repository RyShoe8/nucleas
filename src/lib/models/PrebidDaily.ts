import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose';

/**
 * Header bidding detail from Ad Manager: one row per company, day, website, exchange, display/native and price point.
 * The daily totals live in MetricSnapshot (prebid_revenue, prebid_impressions); these rows are the breakdown behind them.
 * Each sync replaces the rows for the days it covered, so a revised day never keeps stale rows.
 */
const prebidDailySchema = new Schema(
  {
    organizationId: { type: Schema.Types.ObjectId, required: true },
    companyId: { type: Schema.Types.ObjectId, ref: 'Client', required: true },
    /** YYYY-MM-DD in the network's reporting timezone. */
    date: { type: String, required: true },
    /** Canonical host, no www. */
    site: { type: String, required: true },
    /** The hb_bidder value (e.g. "rubicon"), "amazon", or "unknown" when the request carried no exchange. */
    exchange: { type: String, required: true },
    format: { type: String, enum: ['display', 'native'], required: true },
    /** Line item rate (the price point) in micros per 1,000 impressions. */
    cpmMicros: { type: Number, required: true },
    impressions: { type: Number, required: true },
    /** Estimated revenue (impressions × rate) in micros. */
    revenueMicros: { type: Number, required: true },
    /** Lowercase ISO currency of the network. */
    currency: { type: String, required: true },
  },
  { timestamps: true }
);
prebidDailySchema.index({ companyId: 1, date: 1, site: 1, exchange: 1, format: 1, cpmMicros: 1 }, { unique: true });

export type PrebidDailyDoc = InferSchemaType<typeof prebidDailySchema>;
export const PrebidDaily: Model<PrebidDailyDoc> = (mongoose.models.PrebidDaily as Model<PrebidDailyDoc> | undefined) ?? mongoose.model<PrebidDailyDoc>('PrebidDaily', prebidDailySchema);
