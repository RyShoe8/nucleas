import type { AttentionAnswer, AttentionItem, AttentionQuestion } from './types';

/** Questions a job's designer asked, cleaned for display: at most 6 questions with at most 6 options each. */
export function cleanQuestions(raw: unknown): AttentionQuestion[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap(q => {
    if (!q || typeof q !== 'object') return [];
    const { id, question, options, recommended } = q as Record<string, unknown>;
    if (typeof id !== 'string' || typeof question !== 'string' || !Array.isArray(options)) return [];
    const opts = options.flatMap(o => o && typeof o === 'object' && typeof (o as { id?: unknown }).id === 'string' && typeof (o as { label?: unknown }).label === 'string'
      ? [{ id: (o as { id: string }).id, label: (o as { label: string }).label.slice(0, 160) }] : []).slice(0, 6);
    return [{ id, question: question.slice(0, 500), options: opts, ...(typeof recommended === 'string' && opts.some(o => o.id === recommended) ? { recommended } : {}) }];
  }).slice(0, 6);
}

/** Decides how each request can be answered in place. Only three safe, already supported actions are offered:
 *  answering a job's open questions, approving or denying a requested external action (managers are checked when
 *  answering), and retrying a failed run once. Reviews of results, budgets and publishing still open their screen. */
export function answerFor(item: AttentionItem, context: { questionsByJob: Map<string, AttentionQuestion[]>; failedRunIds: Set<string> }): AttentionAnswer | undefined {
  const jobId = item.payload.jobId;
  if (jobId && item.id === `job:${jobId}:needs_answers`) {
    const questions = context.questionsByJob.get(jobId) ?? [];
    return questions.length ? { kind: 'questions', questions } : undefined;
  }
  if (item.id.startsWith('approval:') && item.payload.approvalId) return { kind: 'decide', approveLabel: 'Approve', denyLabel: 'Deny' };
  if (jobId && context.failedRunIds.has(item.id)) return { kind: 'retry' };
  return undefined;
}
