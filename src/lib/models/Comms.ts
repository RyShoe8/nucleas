import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose';

/**
 * Comms: one inbox for social replies, mentions and direct messages (Bluesky first; Facebook and Gmail later).
 *
 * An inbox is the unit of access. A Personal inbox has one owner and nobody else reads it. A Team inbox is created by
 * an administrator; people who can see its company add it to their Comms and become members, and leads manage it.
 * Each connected account (a source) belongs to exactly one inbox, so an item is never in two queues.
 */

export const COMMS_INBOX_KINDS = ['personal', 'team'] as const;
export const COMMS_MEMBER_ROLES = ['lead', 'member'] as const;
export const COMMS_CHANNELS = ['bluesky', 'facebook_page', 'gmail'] as const;
export const COMMS_CONVERSATION_KINDS = ['reply', 'mention', 'quote', 'dm'] as const;
export type CommsInboxKind = (typeof COMMS_INBOX_KINDS)[number];
export type CommsMemberRole = (typeof COMMS_MEMBER_ROLES)[number];
export type CommsChannel = (typeof COMMS_CHANNELS)[number];
export type CommsConversationKind = (typeof COMMS_CONVERSATION_KINDS)[number];

const memberSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, required: true },
    role: { type: String, enum: COMMS_MEMBER_ROLES, required: true, default: 'member' },
    addedAt: { type: Date, default: () => new Date() },
  },
  { _id: false }
);

const inboxSchema = new Schema(
  {
    organizationId: { type: Schema.Types.ObjectId, required: true, immutable: true },
    kind: { type: String, enum: COMMS_INBOX_KINDS, required: true },
    name: { type: String, required: true, trim: true, maxlength: 80 },
    /** Team inboxes for one company are offered to the people who can see that company; none: the whole org. */
    companyId: { type: Schema.Types.ObjectId, default: null },
    /** Personal inboxes only. */
    ownerUserId: { type: Schema.Types.ObjectId },
    /** Team inboxes only. */
    members: { type: [memberSchema], default: [] },
    /** What the AI employee may do here. Drafting and auto-send arrive in later work; nothing is sent by AI today. */
    autonomy: { type: String, enum: ['off', 'draft', 'send_by_rule'], default: 'off' },
    createdByUserId: { type: Schema.Types.ObjectId, required: true },
  },
  { timestamps: true }
);
inboxSchema.index({ organizationId: 1, kind: 1, companyId: 1 });
inboxSchema.index({ organizationId: 1, 'members.userId': 1 });
inboxSchema.index({ organizationId: 1, ownerUserId: 1 });

const sourceSchema = new Schema(
  {
    organizationId: { type: Schema.Types.ObjectId, required: true, immutable: true },
    inboxId: { type: Schema.Types.ObjectId, required: true },
    channel: { type: String, enum: COMMS_CHANNELS, required: true },
    /** Company integration ID, or a source-local identity for a credential connected directly in Comms. */
    connectionId: { type: Schema.Types.ObjectId, required: true },
    credentialSealed: { type: String, maxlength: 4000, select: false },
    companyId: { type: Schema.Types.ObjectId, default: null },
    /** The account as the platform names it (handle) and its stable id (Bluesky DID). */
    handle: { type: String, maxlength: 300, default: '' },
    accountId: { type: String, maxlength: 300, default: '' },
    displayName: { type: String, maxlength: 200, default: '' },
    avatar: { type: String, maxlength: 2000, default: '' },
    /** null: not tested yet; false: the credential cannot read direct messages. */
    dmAccess: { type: Boolean, default: null },
    /** Newest notification already taken in. */
    notificationsSeenAt: { type: Date },
    syncingUntil: { type: Date },
    lastSyncAt: { type: Date },
    lastSyncOk: { type: Boolean },
    lastSyncError: { type: String, maxlength: 300 },
    needsReauth: { type: Boolean, default: false },
    addedByUserId: { type: Schema.Types.ObjectId },
  },
  { timestamps: true }
);
sourceSchema.index({ organizationId: 1, connectionId: 1 }, { unique: true });
sourceSchema.index({ organizationId: 1, inboxId: 1 });
sourceSchema.index({ lastSyncAt: 1 });

const personSchema = new Schema(
  {
    id: { type: String, maxlength: 300, default: '' },
    handle: { type: String, maxlength: 300, default: '' },
    displayName: { type: String, maxlength: 200, default: '' },
    avatar: { type: String, maxlength: 2000, default: '' },
  },
  { _id: false }
);

const embedSchema = new Schema(
  {
    images: { type: [{ _id: false, thumb: String, full: String, alt: String }], default: undefined },
    video: { type: new Schema({ playlist: String, thumbnail: String, alt: String }, { _id: false }), default: undefined },
    external: { type: new Schema({ uri: String, title: String, description: String, thumb: String }, { _id: false }), default: undefined },
    quote: { type: new Schema({ uri: String, url: String, handle: String, displayName: String, text: String }, { _id: false }), default: undefined },
  },
  { _id: false }
);

const contextPostSchema = new Schema({
  uri: { type: String, required: true, maxlength: 600 },
  url: { type: String, maxlength: 1000 },
  text: { type: String, maxlength: 10_000, default: '' },
  author: { type: personSchema, default: () => ({}) },
  embed: { type: embedSchema, default: undefined },
  publishedAt: { type: Date, required: true },
  stats: { likes: Number, reposts: Number, replies: Number, quotes: Number },
  statsAt: Date,
}, { _id: false });

const conversationSchema = new Schema(
  {
    organizationId: { type: Schema.Types.ObjectId, required: true, immutable: true },
    inboxId: { type: Schema.Types.ObjectId, required: true },
    sourceId: { type: Schema.Types.ObjectId, required: true },
    companyId: { type: Schema.Types.ObjectId, default: null },
    channel: { type: String, enum: COMMS_CHANNELS, required: true },
    kind: { type: String, enum: COMMS_CONVERSATION_KINDS, required: true },
    /** Bluesky: the thread's root post URI, or `convo:<id>` for direct messages. */
    externalThreadId: { type: String, required: true, maxlength: 600 },
    /** Our own post this conversation is under, when it is one of ours. */
    postUri: { type: String, maxlength: 600 },
    /** Original thread post, including external authors; never added to Our posts. */
    contextPost: { type: contextPostSchema, default: undefined },
    contact: { type: personSchema, default: () => ({}) },
    preview: { type: String, maxlength: 400, default: '' },
    lastInboundAt: { type: Date },
    lastOutboundAt: { type: Date },
    needsDismissed: { type: Map, of: Date, default: undefined },
    lastMessageAt: { type: Date, required: true },
    status: { type: String, enum: ['open', 'done'], default: 'open' },
    assigneeUserId: { type: Schema.Types.ObjectId, default: null },
    /** Someone is writing a reply. Expires on its own. */
    claim: { userId: { type: Schema.Types.ObjectId }, until: { type: Date } },
    /** Bumped by every new message in either direction: a reply is only sent against the version its writer saw. */
    version: { type: Number, default: 0 },
    /** Held for the seconds a reply is being posted, so two sends can never run at once. */
    sendLock: { key: { type: String, maxlength: 100 }, until: { type: Date } },
  },
  { timestamps: true }
);
conversationSchema.index({ organizationId: 1, sourceId: 1, externalThreadId: 1 }, { unique: true });
conversationSchema.index({ organizationId: 1, inboxId: 1, status: 1, lastMessageAt: -1 });
conversationSchema.index({ organizationId: 1, postUri: 1 });
conversationSchema.index({ organizationId: 1, 'contact.id': 1 });

const messageSchema = new Schema(
  {
    organizationId: { type: Schema.Types.ObjectId, required: true, immutable: true },
    conversationId: { type: Schema.Types.ObjectId, required: true },
    sourceId: { type: Schema.Types.ObjectId, required: true },
    direction: { type: String, enum: ['in', 'out'], required: true },
    /** Post URI or chat message id. */
    externalId: { type: String, required: true, maxlength: 600 },
    cid: { type: String, maxlength: 200 },
    url: { type: String, maxlength: 1000 },
    author: { type: personSchema, default: () => ({}) },
    text: { type: String, maxlength: 10_000, default: '' },
    embed: { type: embedSchema, default: undefined },
    /** For replies: what this post answers, so our reply can thread under it. */
    replyRoot: { uri: String, cid: String },
    replyParent: { uri: String, cid: String },
    sentAt: { type: Date, required: true },
    sentByUserId: { type: Schema.Types.ObjectId },
    /** Client-made key for a send: the same key never posts twice. */
    idempotencyKey: { type: String, maxlength: 100 },
  },
  { timestamps: true }
);
messageSchema.index({ organizationId: 1, sourceId: 1, externalId: 1 }, { unique: true });
messageSchema.index({ organizationId: 1, conversationId: 1, sentAt: 1 });
messageSchema.index({ organizationId: 1, idempotencyKey: 1 }, { unique: true, partialFilterExpression: { idempotencyKey: { $type: 'string' } } });

/** Our own published posts, with the whole post and its numbers, for the Posts tab. */
const postSchema = new Schema(
  {
    organizationId: { type: Schema.Types.ObjectId, required: true, immutable: true },
    inboxId: { type: Schema.Types.ObjectId, required: true },
    sourceId: { type: Schema.Types.ObjectId, required: true },
    channel: { type: String, enum: COMMS_CHANNELS, required: true },
    uri: { type: String, required: true, maxlength: 600 },
    cid: { type: String, maxlength: 200 },
    url: { type: String, maxlength: 1000 },
    text: { type: String, maxlength: 10_000, default: '' },
    embed: { type: embedSchema, default: undefined },
    publishedAt: { type: Date, required: true },
    stats: { likes: { type: Number, default: 0 }, reposts: { type: Number, default: 0 }, replies: { type: Number, default: 0 }, quotes: { type: Number, default: 0 } },
    statsAt: { type: Date },
  },
  { timestamps: true }
);
postSchema.index({ organizationId: 1, sourceId: 1, uri: 1 }, { unique: true });
postSchema.index({ organizationId: 1, inboxId: 1, publishedAt: -1 });

/** Per person: how far they have read a conversation, so in a Team inbox your unread is yours. */
const readStateSchema = new Schema(
  {
    organizationId: { type: Schema.Types.ObjectId, required: true, immutable: true },
    userId: { type: Schema.Types.ObjectId, required: true },
    conversationId: { type: Schema.Types.ObjectId, required: true },
    readAt: { type: Date, required: true },
  },
  { timestamps: false }
);
readStateSchema.index({ organizationId: 1, userId: 1, conversationId: 1 }, { unique: true });

function modelFor<T>(name: string, definition: Schema<T>): Model<T> {
  return (mongoose.models[name] as Model<T> | undefined) ?? mongoose.model<T>(name, definition);
}

export type CommsInboxDoc = InferSchemaType<typeof inboxSchema>;
export type CommsSourceDoc = InferSchemaType<typeof sourceSchema>;
export type CommsConversationDoc = InferSchemaType<typeof conversationSchema>;
export type CommsMessageDoc = InferSchemaType<typeof messageSchema>;
export type CommsPostDoc = InferSchemaType<typeof postSchema>;
export type CommsReadStateDoc = InferSchemaType<typeof readStateSchema>;
export const CommsInbox = modelFor<CommsInboxDoc>('CommsInbox', inboxSchema);
export const CommsSource = modelFor<CommsSourceDoc>('CommsSource', sourceSchema);
export const CommsConversation = modelFor<CommsConversationDoc>('CommsConversation', conversationSchema);
export const CommsMessage = modelFor<CommsMessageDoc>('CommsMessage', messageSchema);
export const CommsPost = modelFor<CommsPostDoc>('CommsPost', postSchema);
export const CommsReadState = modelFor<CommsReadStateDoc>('CommsReadState', readStateSchema);
