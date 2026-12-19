import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose';

/**
 * Team chat inside Comms: channels for the whole organization (or chosen people) and direct messages between two people.
 * A channel with no members is open to everyone in the organization. Read positions live on the channel per person.
 * A room is a live meeting: people talk (typed or by voice) with one AI teammate in the room, and ending it saves an outcome.
 */
export const TEAM_CHANNEL_KINDS = ['channel', 'dm', 'room'] as const;

const readSchema = new Schema({ userId: { type: Schema.Types.ObjectId, required: true }, at: { type: Date, required: true } }, { _id: false });

const channelSchema = new Schema({
  organizationId: { type: Schema.Types.ObjectId, required: true, immutable: true, index: true },
  kind: { type: String, enum: TEAM_CHANNEL_KINDS, required: true, immutable: true },
  name: { type: String, trim: true, maxlength: 60, default: '' },
  topic: { type: String, trim: true, maxlength: 200, default: '' },
  memberUserIds: { type: [Schema.Types.ObjectId], default: [] },
  /** Sorted pair key for direct messages, so the same two people always share one conversation. */
  dmKey: { type: String, maxlength: 60 },
  reads: { type: [readSchema], default: [] },
  lastMessageAt: { type: Date },
  /** Rooms only: the AI teammate in the room (the first one when several), the company it is about, and how it ended. */
  teammateRole: { type: String, maxlength: 30 },
  /** Rooms only: every AI teammate in the room, in the order they were added. Older rooms have only teammateRole. */
  teammateRoles: { type: [String], default: undefined },
  companyId: { type: Schema.Types.ObjectId },
  endedAt: { type: Date },
  agenda: {type:String,maxlength:2000},
  virtualIds: {type:[String],default:undefined},
  invitedIds: {type:[Schema.Types.ObjectId],default:undefined},
  planText: {type:String,maxlength:40000},
  planStatus: {type:String,enum:['draft','approved','rejected']},
  planRevision: {type:Number,default:0},
  planSuggestion: {type:String,maxlength:40000},
  lastInsight: Date,
  outcome: { type: String, maxlength: 6000 },
  createdByUserId: { type: Schema.Types.ObjectId, required: true },
}, { timestamps: true });
channelSchema.index({ organizationId: 1, dmKey: 1 }, { unique: true, partialFilterExpression: { dmKey: { $type: 'string' } } });
channelSchema.index({ organizationId: 1, kind: 1, name: 1 }, { unique: true, partialFilterExpression: { kind: 'channel' } });

const messageSchema = new Schema({
  organizationId: { type: Schema.Types.ObjectId, required: true, immutable: true },
  channelId: { type: Schema.Types.ObjectId, required: true, immutable: true },
  authorUserId: { type: Schema.Types.ObjectId, required: true, immutable: true },
  text: { type: String, required: true, maxlength: 4000 },
  /** Set when the room's AI teammate wrote this (authorUserId is then the person who asked). */
  teammateRole: { type: String, maxlength: 30 },
  speakerName: {type:String,maxlength:100},
  responseState: {type:String,enum:['queued','routing','answered','quiet','failed']},
  /** Spoken in a voice room and transcribed. */
  voice: { type: Boolean },
}, { timestamps: true });
messageSchema.index({ channelId: 1, createdAt: -1 });

export type TeamChannelDoc = InferSchemaType<typeof channelSchema>;
export type TeamMessageDoc = InferSchemaType<typeof messageSchema>;
export const TeamChannel: Model<TeamChannelDoc> = mongoose.models.TeamChannel || mongoose.model<TeamChannelDoc>('TeamChannel', channelSchema);
export const TeamMessage: Model<TeamMessageDoc> = mongoose.models.TeamMessage || mongoose.model<TeamMessageDoc>('TeamMessage', messageSchema);
