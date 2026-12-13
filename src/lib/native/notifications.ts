import type { AttentionItem, AttentionResponse } from '@/lib/attention/types';

/**
 * Phone notifications for Needs You, answered from the notification itself in the Nucleas phone app.
 * The same answers as the Needs You list and the desktop bar, sent to /api/os/attention/answer.
 * Approve asks the phone to unlock first: that is the second confirmation for an external action.
 */
export const ACTION_TYPES = [
  { id: 'nucleas-decide', actions: [{ id: 'approve', title: 'Approve', requiresAuthentication: true, foreground: false }, { id: 'deny', title: 'Deny', destructive: true }] },
  { id: 'nucleas-retry', actions: [{ id: 'retry', title: 'Run again' }] },
  { id: 'nucleas-reply', actions: [{ id: 'reply', title: 'Reply', input: true, inputButtonTitle: 'Send', inputPlaceholder: 'Your answer' }] },
] as const;

export interface PhoneNotification { id: number; title: string; body: string; actionTypeId?: string; extra: { itemId: string; moduleId: string; payload: Record<string, string> } }

/** Notification ids must be 32-bit integers; the same request always gets the same id, so it is never shown twice. */
export function notificationId(itemId: string): number {
  let h = 0;
  for (let i = 0; i < itemId.length; i++) h = (Math.imul(h, 31) + itemId.charCodeAt(i)) | 0;
  return Math.abs(h) % 2_000_000_000 + 1;
}

export function notificationFor(item: AttentionItem): PhoneNotification {
  const kind = item.answer?.kind;
  const question = kind === 'questions' && item.answer?.kind === 'questions' ? item.answer.questions[0] : undefined;
  return {
    id: notificationId(item.id),
    title: `${item.employeeName} · ${item.companyName}`.slice(0, 80),
    body: (question ? question.question : item.title + (item.detail ? `\n${item.detail}` : '')).slice(0, 240),
    ...(kind === 'decide' ? { actionTypeId: 'nucleas-decide' } : kind === 'retry' ? { actionTypeId: 'nucleas-retry' } : question ? { actionTypeId: 'nucleas-reply' } : {}),
    extra: { itemId: item.id, moduleId: item.moduleId, payload: item.payload },
  };
}

/** What a tapped notification action answers, or null when it should just open the request. */
export function responseForAction(item: AttentionItem | undefined, actionId: string, input?: string): AttentionResponse | null {
  const answer = item?.answer;
  if (!answer) return null;
  if (answer.kind === 'decide' && (actionId === 'approve' || actionId === 'deny')) return { kind: 'decide', decision: actionId };
  if (answer.kind === 'retry' && actionId === 'retry') return { kind: 'retry' };
  if (answer.kind === 'questions' && actionId === 'reply') {
    const text = input?.trim(), question = answer.questions[0];
    if (!text || !question) return null;
    // A reply that matches an offered option counts as choosing it.
    const option = question.options.find(o => o.label.toLowerCase() === text.toLowerCase());
    return { kind: 'questions', answers: { [question.id]: option ? { option: option.id } : { text: text.slice(0, 1000) } } };
  }
  return null;
}

/** Only requests this phone has not shown yet. Seen ids are kept so a reopened app does not notify again. */
export function newItems(items: AttentionItem[], seen: string[]): AttentionItem[] {
  const known = new Set(seen);
  return items.filter(i => !known.has(i.id));
}
