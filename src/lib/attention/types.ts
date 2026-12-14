export const ATTENTION_CHANGE_EVENTS = ['nucleas:jobs-changed', 'nucleas:voice-changed', 'nucleas:voice-generated', 'nucleas:marketing-plan-changed', 'nucleas:attention-snoozed', 'nucleas:three-d-changed'] as const;
export const DIGEST_MINUTES = [0, 30, 60, 120, 180, 360, 720, 1440] as const;
export type DigestMinutes = typeof DIGEST_MINUTES[number];
export const DIGEST_LABELS: Record<DigestMinutes, string> = { 0: 'Email off', 30: 'Every 30 minutes', 60: 'Every hour', 120: 'Every 2 hours', 180: 'Every 3 hours', 360: 'Every 6 hours', 720: 'Every 12 hours', 1440: 'Every 24 hours' };
export interface AttentionQuestion { id: string; question: string; options: { id: string; label: string }[]; recommended?: string }
/** How a request can be answered where it is shown (Needs You, the desktop bar, a phone notification) without opening its screen.
 *  questions: pick an option (or type) for each of the teammate's questions. decide: approve or deny a requested external action.
 *  retry: run the work once more after a failed run. Anything else still opens its screen. */
export type AttentionAnswer =
  | { kind: 'questions'; questions: AttentionQuestion[] }
  | { kind: 'decide'; approveLabel: string; denyLabel: string }
  | { kind: 'retry' };
export interface AttentionItem { id: string; companyId: string; companyName: string; employeeName: string; title: string; detail: string; since: string; moduleId: string; payload: Record<string, string>; href: string; answer?: AttentionAnswer }
export type AttentionResponse = { kind: 'questions'; answers: Record<string, { option?: string; text?: string }> } | { kind: 'decide'; decision: 'approve' | 'deny' } | { kind: 'retry' };

/** Validates a response against the answer the item offers. Returns a message for the person when it does not fit. */
export function attentionResponseError(answer: AttentionAnswer | undefined, response: unknown): string | null {
  if (!answer) return 'Open this request to answer it.';
  const r = response as Partial<AttentionResponse> | null;
  if (!r || r.kind !== answer.kind) return 'This answer does not fit the request. Refresh and try again.';
  if (answer.kind === 'questions') {
    const answers = (r as { answers?: unknown }).answers;
    if (!answers || typeof answers !== 'object' || Array.isArray(answers)) return 'Answer at least one question.';
    const given = Object.entries(answers as Record<string, { option?: unknown; text?: unknown }>);
    if (!given.length) return 'Answer at least one question.';
    for (const [id, value] of given) {
      const question = answer.questions.find(q => q.id === id);
      if (!question || !value || typeof value !== 'object') return 'One of the answers is for a question that is no longer open.';
      const option = typeof value.option === 'string' ? value.option : undefined, text = typeof value.text === 'string' ? value.text.trim() : '';
      if (option && !question.options.some(o => o.id === option)) return `Choose one of the offered answers for "${question.question}".`;
      if (!option && !text) return `Answer "${question.question}".`;
      if (text.length > 1000) return 'Keep a typed answer under 1,000 characters.';
    }
  }
  if (answer.kind === 'decide' && !['approve', 'deny'].includes((r as { decision?: unknown }).decision as string)) return 'Choose approve or deny.';
  return null;
}
export function attentionLink(moduleId: string, payload: Record<string, string>) {
  const url = new URL('/os/desktop', 'https://nucleas.app');
  url.searchParams.set('module', moduleId); url.searchParams.set('payload', JSON.stringify(payload));
  return url.href;
}

/** A credit snooze follows the billing account across retries and low-balance/refill transitions. */
export function attentionSnoozeKey(itemId: string): string {
  return itemId.replace(/^provider-(?:refill|balance):([^:]+):\d+$/, 'provider-credit:$1');
}
