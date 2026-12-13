/** The "## Plan" section of a meeting reply, or null when the reply has none. */
export function extractPlan(answer: string): string | null {
  const lines = answer.replace('<!-- nucleas-slides -->', '').split('\n');
  const start = lines.findIndex(line => /^#{1,4}\s*(?:\*\*)?\s*(?:(?:revised|updated|draft|final|current|proposed)\s+)?plan\b/i.test(line.trim()));
  if (start < 0) return null;
  const level = /^#+/.exec(lines[start].trim())![0].length;
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i++) {
    const heading = /^(#+)\s/.exec(lines[i].trim());
    if (heading && heading[1].length <= level) { end = i; break; }
  }
  const body = lines.slice(start + 1, end).join('\n').trim();
  return body.length >= 20 ? body : null;
}

/** The first message of a meeting: ask the team for a draft. */
export function draftRequest(topic: string): string {
  return `Draft a plan for: ${topic}\n\nDiscuss it from each of your specialties, then write the complete plan under a "## Plan" heading: the goal, concrete steps with who owns each, a rough timeline, costs, and risks. List open questions for us to discuss after the plan.`;
}

/** A discussion round: the person's note plus the plan as it stands now, so their own edits count. */
export function discussRequest(plan: string, note: string): string {
  return `Here is the current plan, including any edits I made:\n\n"""\n${plan.slice(0, 20_000)}\n"""\n\n${note}\n\nRespond to this as a team, then write the complete revised plan under a "## Plan" heading.`;
}

/** A discussion round that hands the team what a fresh-eyes reviewer, who saw only the plan, flagged. */
export function freshEyesRequest(plan: string, issues: readonly { problem: string; fix?: string }[]): string {
  const list = issues.map((i, n) => `${n + 1}. ${i.problem}${i.fix ? ` (suggested fix: ${i.fix})` : ''}`).join('\n');
  return discussRequest(plan, `A reviewer who read only this plan, not our meeting, flagged these gaps:\n${list}\n\nFix the ones that are real. For any you think needs no change, say why in one line. Ask me about anything only I can decide.`);
}
