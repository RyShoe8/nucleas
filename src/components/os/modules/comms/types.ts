export { api, post, shortDate } from '../mail/types';

export interface Person { id: string; handle: string; displayName: string; avatar: string }
export interface Embed {
    images?: { thumb: string; full: string; alt: string }[];
    video?: { playlist: string; thumbnail: string; alt: string };
    external?: { uri: string; title: string; description: string; thumb: string };
    quote?: { uri: string; url: string; handle: string; displayName: string; text: string };
}

export interface Source {
    id: string;
    channel: string;
    handle: string;
    displayName: string;
    avatar: string;
    companyId: string | null;
    dmAccess: boolean | null;
    lastSyncAt: string | null;
    lastSyncOk: boolean | null;
    lastSyncError: string | null;
    needsReauth: boolean;
}

export interface Inbox {
    id: string;
    kind: 'personal' | 'team';
    name: string;
    companyId: string | null;
    companyName: string | null;
    myRole: 'owner' | 'lead' | 'member' | null;
    canManage: boolean;
    members: { userId: string; name: string; role: 'lead' | 'member' }[];
    sources: Source[];
    open: number;
}

export interface InboxesResponse {
    inboxes: Inbox[];
    available: { id: string; name: string; companyName: string | null }[];
    administered: Inbox[];
    connectable: { connectionId: string; companyId: string | null; companyName: string | null; label: string; inboxName: string | null }[];
    canCreateTeam: boolean;
    companies: { id: string; name: string }[];
    me: string;
}

export interface QueueItem {
    id: string;
    inboxId: string;
    inboxName: string;
    channel: string;
    kind: 'reply' | 'mention' | 'quote' | 'dm';
    account: string;
    companyId: string | null;
    contact: Person;
    preview: string;
    lastMessageAt: string;
    status: 'open' | 'done';
    unread: boolean;
    assignee: { userId: string; name: string } | null;
    replying: { userId: string; name: string } | null;
    postUri: string | null;
}

export interface Message {
    id: string;
    direction: 'in' | 'out';
    author: Person;
    text: string;
    embed: Embed | null;
    url: string;
    sentAt: string;
    sentBy: string | null;
}

export interface Post {
    id: string;
    channel: string;
    account: string;
    url: string;
    text: string;
    embed: Embed | null;
    publishedAt: string;
    stats: { likes: number; reposts: number; replies: number; quotes: number };
    statsAt: string | null;
    open: number;
    unread: number;
}

export interface ConversationDetail {
    item: QueueItem;
    version: number;
    messages: Message[];
    post: Post | null;
    otherConversations: QueueItem[];
    members: { userId: string; name: string }[];
    canReply: boolean;
    replyLimit: number;
}

export const KIND_LABEL: Record<QueueItem['kind'], string> = { reply: 'Reply', mention: 'Mention', quote: 'Quote', dm: 'Direct message' };

export const personName = (p: Person) => p.displayName || (p.handle ? `@${p.handle}` : 'Someone');

/** A send key for one draft: the server posts each key at most once. */
export function newSendKey(): string {
    const c = globalThis.crypto;
    if (c?.randomUUID) return c.randomUUID();
    return `k${Date.now().toString(36)}${Math.random().toString(36).slice(2)}${Math.random().toString(36).slice(2)}`;
}
