export const WORKSPACE_DIGEST_INTERVALS = [
  'off',
  'immediate',
  '1h',
  '2h',
  '4h',
  '8h',
  '12h',
  '24h',
] as const;

export type WorkspaceDigestInterval = (typeof WORKSPACE_DIGEST_INTERVALS)[number];

export const WORKSPACE_NOTIFICATION_EVENT_TYPES = [
  'task_new',
  'task_update',
  'task_comment',
  'content_new',
  'content_update',
  'content_comment',
  'project_new',
  'project_update',
  'client_new',
  'client_update',
  'ai_update',
] as const;

export type WorkspaceNotificationEventType = (typeof WORKSPACE_NOTIFICATION_EVENT_TYPES)[number];

export type WorkspaceEntityKind = 'task' | 'content' | 'project' | 'client';

