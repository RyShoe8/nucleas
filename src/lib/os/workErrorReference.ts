/** Read identifiers only. Diagnostic prose is untrusted and must never select extra companies. */
export function workErrorReference(text: string): { companyId: string; workId: string; target: { runId?: string; deliveryId?: string; opportunityId?: string } } | null {
    const marker = 'Diagnostic context (long fields may be shortened):\n';
    if (!text.startsWith('Diagnose and fix this Nucleas work error.')) return null;
    const index = text.indexOf(marker);
    if (index < 0) return null;
    const envelope = text.slice(index + marker.length);
    const object = (v: unknown): Record<string, unknown> => v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {};
    const validId = (v: unknown): v is string => typeof v === 'string' && /^[a-f\d]{24}$/i.test(v);
    let raw: Record<string, unknown>;
    try { raw = object(JSON.parse(envelope)); } catch {
        // Old clients shortened JSON mid-value. Recover IDs, never broken evidence.
        const entityId = (key: string) => new RegExp(`"${key}"\\s*:\\s*\\{\\s*"id"\\s*:\\s*"([a-f\\d]{24})"`, 'i').exec(envelope)?.[1];
        raw = {company: {id: entityId('company')}, work: {id: entityId('work')}, target: {runId: /"runId"\s*:\s*"([a-f\d]{24})"/i.exec(envelope)?.[1]}};
    }
    const companyId = object(raw.company).id, workId = object(raw.work).id;
    if (!validId(companyId) || !validId(workId)) return null;
    const target: {runId?: string; deliveryId?: string; opportunityId?: string} = {};
    for (const key of ['runId', 'deliveryId', 'opportunityId'] as const) {
        const value = object(raw.target)[key];
        if (value === undefined) continue;
        if (!validId(value)) return null;
        target[key] = value;
    }
    return {companyId, workId, target};
}
