import type { OpenWindowOptions } from './types';
/** Preserve old office, notification and native-launcher links. */
export function workspaceTarget(moduleId: string, options?: OpenWindowOptions) {
    const payload = options?.payload;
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
