/** Keep the actual failure ahead of long instructions, and always serialize valid JSON. */
export function repairEvidence(value: unknown): string {
    const object = (v: unknown): Record<string, unknown> => v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {};
    const text = (v: unknown, max: number) => typeof v === 'string' ? v.slice(0, max) : undefined;
    const source = object(value), work = object(source.work), run = object(source.run);
    const models = Array.isArray(run.models) ? run.models.map(object) : [];
    const envelope = {
        company: object(source.company), target: object(source.target),
        work: { id: work.id, title: text(work.title, 120), status: work.status, skill: work.skill, request: text(work.request, 300), safeguards: Array.isArray(work.safeguards) ? work.safeguards.slice(0, 10).map(rule => text(rule, 250)) : [] },
        run: { id: run.id, status: run.status, error: text(run.error, 600),
            models: [...models.filter(m => m.error), ...models.filter(m => !m.error)].slice(0, 4).map(m => ({
                stage: m.stage, model: m.model, error: text(m.error, 500),
                assignment: text(m.assignment, 220), outcome: text(m.outcome, 220),
            })),
            issues: Array.isArray(run.issues) ? run.issues.slice(0, 8).map(issue => { const item = object(issue); return { field: text(item.field, 60), problem: text(item.problem, 220) }; }) : [],
            summary: text(run.summary, 300), gaps: Array.isArray(run.gaps) ? run.gaps.slice(0, 4).map(gap => text(gap, 160)) : [],
        },
    };
    // Bound values before serialization; never slice through the error or leave invalid JSON.
    const compact = (value: unknown, limit: number): unknown => typeof value === 'string' ? value.slice(0, limit)
        : Array.isArray(value) ? value.map(item => compact(item, limit))
        : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([key, item]) => [key, compact(item, limit)])) : value;
    for (const limit of [600, 400, 250, 150, 80]) {
        const serialized = JSON.stringify(compact(envelope, limit));
        if (serialized.length <= 4400) return serialized;
    }
    return JSON.stringify({ work: { id: work.id }, run: { id: run.id, error: text(run.error, 600) } });
}

/** Decode structured tool evidence into individually labelled literal passages, not escaped JSON.
 * These remain saved-run reports, never independently verified claims about an external site. */
export function readableDiagnosticEvidence(value: unknown): string {
    const lines: string[] = [];
    const visit = (item: unknown, path: string) => {
        if (item && typeof item === 'object') {
            for (const [key, child] of Object.entries(item)) visit(child, path ? `${path}.${key}` : key);
        } else if (item !== undefined) lines.push(`${path}:\n${String(item)}`);
    };
    visit(value, 'saved');
    return lines.join('\n\n');
}

/** Repository workers and reviewers need the same complete, already bounded repair request. */
export function planningRequestExcerpt(request: string, ordinaryLimit: number): string {
    return request.slice(0, /^Investigate and prepare a repair plan for failed Nucleas work [a-f\d]{24}/i.test(request) ? 6000 : ordinaryLimit);
}

export const REPAIR_ANSWER_RULES = [
    'Treat the saved run as evidence of what Nucleas reported, not proof of external website facts.',
    'For evidence quotes, copy literal labelled passages from the supplied saved-run facts, including the field label when the value is short. Do not reconstruct JSON, paraphrase quotations, or cite an inferred cause as if it was reported. Inspect model errors separately from candidate validation errors.',
    'Preserve the exact retry scope: a limit across prior runs is not a limit on one candidate.',
    'An unverified submission path is not a proven absence. Manual navigation does not make a form non-self-service.',
    'Do not claim metrics were unavailable unless a tool result establishes that. A recommendation need not be mathematically proven.',
    'Preserve the work safeguards. Verification is read-only: inspect instructions, forms, cost and link policy. Never propose dummy/test submissions, account creation, or sending as verification of recommendations-only work.',
    'Preserve requirement strength: preferences are not hard cutoffs. Never add qualifying conditions such as social posting frequency unless the saved brief requires them. A clipped diagnostic quote does not prove the original source was truncated. Do not declare a candidate poisoned or a reset the only remedy without evidence.',
    'Virtual employee names are not human reviewers. Clearly label proposed changes separately from executed actions.',
].join('\n');

/** Do not show rejected repair instructions as the answer when editorial correction fails. */
export function unverifiedRepairSummary(diagnostic: unknown): string {
    const obj = (v: unknown): Record<string, unknown> => v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {};
    const run = obj(obj(diagnostic).run);
    const quoted = (v: unknown) => typeof v === 'string' ? v.slice(0, 1000).split('\n').map(line => '> ' + line).join('\n') : '';
    return [
        'The generated diagnosis did not pass evidence review, so its proposed repairs have been withheld.',
        '## What the saved run reports',
        quoted(run.error) || 'The inspected record did not include a run error.',
        'This describes the saved failure; it does not independently establish the candidate website’s eligibility.',
        '## Repair plan',
        '1. **Work owner:** Inspect the exact saved validation issues and their original sources. Check the relevant requirements using read-only tools; preserve the responsibility’s safeguards.',
        '2. **Work owner:** Correct unsupported inputs or choose another evidence-supported approach. For a research candidate that remains unverified, exclude it from this attempt and scout another; require exact supporting passages.',
        '3. **Nucleas engineering:** Inspect the failed research and retry path. Propose a code change only if repository evidence establishes a defect, with regression checks and human approval before execution.',
        '**Changed:** Nothing. These are proposed investigation steps, not completed repairs. No submission, account creation or external retry was performed.',
    ].join('\n\n');
}
