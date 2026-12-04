/** Keep the actual failure ahead of long instructions, and always serialize valid JSON. */
export function repairEvidence(value: unknown): string {
    const object = (v: unknown): Record<string, unknown> => v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {};
    const text = (v: unknown, max: number) => typeof v === 'string' ? v.slice(0, max) : undefined;
    const source = object(value), work = object(source.work), run = object(source.run);
    return JSON.stringify({
        company: object(source.company), target: object(source.target),
        work: { id: work.id, title: text(work.title, 120), status: work.status, skill: work.skill, request: text(work.request, 300) },
        run: { id: run.id, status: run.status, error: text(run.error, 600),
            issues: Array.isArray(run.issues) ? run.issues.slice(0, 8).map(issue => { const item = object(issue); return { field: text(item.field, 60), problem: text(item.problem, 220) }; }) : [],
            summary: text(run.summary, 300), gaps: Array.isArray(run.gaps) ? run.gaps.slice(0, 4).map(gap => text(gap, 160)) : [],
        },
    });
}
