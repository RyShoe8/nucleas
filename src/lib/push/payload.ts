import type { AttentionItem, AttentionResponse } from '@/lib/attention/types';

export interface PushPayload {
  title: string; body: string; tag: string;
  actions: { action: string; title: string }[];
  data: { itemId: string; url: string; responses: Record<string, AttentionResponse> };
}

/** The screen a request opens, as a path on whichever host the app runs on. */
export function openPath(href: string): string {
  try { const u = new URL(href); return u.pathname + u.search; } catch { return '/os/desktop'; }
}

/**
 * One Needs You request as a push notification. Buttons answer in place where it is safe:
 * Deny, Run again, or one of two offered answers. Approving an external action opens the app,
 * so it keeps its second confirmation.
 */
export function pushPayloadFor(item: AttentionItem): PushPayload {
  const answer = item.answer;
  const actions: PushPayload['actions'] = [], responses: Record<string, AttentionResponse> = {};
  let body = item.title + (item.detail ? `\n${item.detail}` : '');
  if (answer?.kind === 'decide') {
    actions.push({ action: 'open', title: `${answer.approveLabel || 'Approve'}…` }, { action: 'deny', title: answer.denyLabel || 'Deny' });
    responses.deny = { kind: 'decide', decision: 'deny' };
  } else if (answer?.kind === 'retry') {
    actions.push({ action: 'retry', title: 'Run again' });
    responses.retry = { kind: 'retry' };
  } else if (answer?.kind === 'questions') {
    const q = answer.questions[0];
    body = q.question;
    if (answer.questions.length === 1 && q.options.length >= 1 && q.options.length <= 2) {
      for (const o of q.options) {
        actions.push({ action: `option-${o.id}`, title: o.label.slice(0, 40) });
        responses[`option-${o.id}`] = { kind: 'questions', answers: { [q.id]: { option: o.id } } };
      }
    } else actions.push({ action: 'open', title: 'Answer' });
  }
  return { title: `${item.employeeName} · ${item.companyName}`.slice(0, 80), body: body.slice(0, 240), tag: item.id, actions, data: { itemId: item.id, url: openPath(item.href), responses } };
}

/** Requests a device has not been told about yet, oldest first, at most a few per run so a backlog is not a flood. */
export function newForDevice(items: AttentionItem[], sentIds: string[], max = 5): AttentionItem[] {
  const sent = new Set(sentIds);
  return items.filter(i => !sent.has(i.id)).slice(0, max);
}

/** Remembers what was sent, newest first, keeping ids that stopped waiting so a flapping request does not notify twice. */
export const rememberSent = (current: string[], previous: string[]) => [...new Set([...current, ...previous])].slice(0, 300);
