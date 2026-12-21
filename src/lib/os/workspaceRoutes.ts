import type { OpenWindowOptions } from './types';
/**
 * Every link to one job, however old, leads to the one job window. Returns null when the link is not about a job:
 * a "team" link may name a code change instead, and a link that also starts new work belongs to Give work.
 */
export function jobTarget(moduleId: string, payload?: Record<string, string>): { moduleId: 'job'; payload: Record<string, string> } | null {
    if (!payload?.jobId || payload.create) return null;
    const tool = moduleId === 'desk' && payload.deskTool && payload.deskTool !== 'desk' ? payload.deskTool : moduleId;
    if (!['job', 'work', 'desk', 'company'].includes(tool)) return null;
    const keep = ['jobId', 'runId', 'opportunityId', 'deliveryId', 'jobTitle', 'companyId', 'companyName', 'role'];
    return { moduleId: 'job', payload: Object.fromEntries(keep.flatMap(key => payload[key] ? [[key, payload[key]]] : [])) };
}
/** The desktop app gives each distinct address its own window, so a job travels as its ids alone. "work" is an app
 *  name every installed version knows; the page it loads shows the job window. */
export function desktopJobPayload(payload: Record<string, string>) {
    return Object.fromEntries(['jobId', 'runId', 'opportunityId', 'deliveryId'].flatMap(key => payload[key] ? [[key, payload[key]]] : []));
}
/** Preserve old office, notification and native-launcher links. */
export function workspaceTarget(moduleId: string, options?: OpenWindowOptions) {
    const payload = options?.payload;
    const job = jobTarget(moduleId, payload);
    if (job) return job;
    if (moduleId === 'mail') return { moduleId: 'comms', payload: { ...payload, view: payload?.view === 'setup' ? 'setup' : 'email' } };
    if (moduleId === 'inbox' || moduleId === 'attention') return { moduleId: 'work', payload: { ...payload, view: 'review' } };
    if (moduleId === 'company' && (payload?.view === 'analytics' || payload?.metric)) return { moduleId: 'company', payload: { ...payload, section: 'analytics' } };
    if (moduleId === 'company' && payload?.section === 'library' && payload.view === 'decisions') return { moduleId: 'company', payload: { ...payload, section: 'work', view: 'history' } };
    // Older Team links can target either a Job or a BuildRequest. Keep their polymorphic resolver.
    if (moduleId === 'team' && payload?.jobId) return { moduleId, payload };
    if (moduleId === 'team' && payload?.companyId) return { moduleId: 'company', payload: { ...payload, section: 'people' } };
    if (moduleId === 'today') return { moduleId: 'companies', payload };
    return { moduleId, payload };
}
export function companySection(section?: string): string {
    return ({ performance: 'analytics', team: 'people', setup: 'settings', connections: 'settings', activity: 'settings', about: 'library' } as Record<string, string>)[section ?? ''] ?? section ?? 'overview';
}

/** Old collection links still open their retained files and evidence. */
export function libraryCollection(view: string): string {
    if (['assets', 'research', 'resources'].includes(view)) return 'resources';
    return ['about', 'plan', 'voice', 'content'].includes(view) ? view : 'about';
}
