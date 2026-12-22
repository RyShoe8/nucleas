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
/**
 * Windows that were merged into another one. Their ids stay valid for good: saved windows, bookmarks, emails,
 * notifications and installed desktop apps still use them, and workspaceTarget sends each one to its new home.
 */
export const RETIRED_WINDOWS = ['attention', 'inbox', 'today', 'growth', 'marketing', 'content', 'building', 'team', 'mail', 'meeting', 'voice', 'companies', 'brand-voice', 'integrations', 'ai-budgets', 'ai-spend', 'ai-routing'] as const;
/** The window and place that a link opens today, whatever it was called when the link was made. */
export function workspaceTarget(moduleId: string, options?: OpenWindowOptions): { moduleId: string; payload?: Record<string, string> } {
    const payload = options?.payload;
    const job = jobTarget(moduleId, payload);
    if (job) return job;
    const to = (id: string, extra: Record<string, string>) => ({ moduleId: id, payload: { ...payload, ...extra } });
    if (moduleId === 'meeting' || (moduleId === 'team' && payload?.view === 'meeting') || (['mail', 'comms'].includes(moduleId) && (payload?.roomTopic || payload?.view === 'meetings'))) return to('comms', { view: 'meetings' });
    switch (moduleId) {
        case 'mail': return to('comms', { view: payload?.view === 'setup' ? 'setup' : 'email' });
        case 'inbox':
        case 'attention': return to('work', { view: 'review' });
        case 'today': return { moduleId: 'company', payload: { view: 'week' } };
        case 'companies': return { moduleId: 'company', ...(payload?.section ? { payload: { section: payload.section } } : {}) };
        case 'integrations': return to('company', { section: 'connections' });
        case 'brand-voice': return to('company', { section: 'library', view: 'voice' });
        // An older Team link can name a code change or a job; the job window finds out which.
        case 'team': {
            if (!payload?.companyId) return { moduleId: 'office' };
            if (!payload.jobId) return to('company', { section: 'people' });
            const { jobId, ...rest } = payload;
            return { moduleId: 'job', payload: { ...rest, buildId: jobId } };
        }
        case 'growth':
        case 'marketing': {
            if (payload?.kind && payload.kind !== 'marketing_plan') return to('work', { create: '1' });
            const view = payload?.view === 'inboxes' || payload?.watchBrief ? 'inboxes' : payload?.view === 'assets' ? 'assets' : 'plan';
            return to('team-space', { space: 'marketing', tab: 'setup', view });
        }
        case 'content': {
            if (payload?.tab === 'jobs') return { moduleId: 'work', payload: { space: 'content', role: 'content', ...(payload.companyId ? { companyId: payload.companyId } : {}) } };
            return to('team-space', { space: 'content', tab: 'setup', view: ['updates', 'games'].includes(payload?.tab ?? '') ? payload!.tab : 'articles' });
        }
        case 'building': return to('team-space', { space: 'engineering', tab: 'setup' });
        case 'voice': return { moduleId: 'assistant', payload };
        case 'ai-budgets': return to('settings', { section: 'budgets' });
        case 'ai-spend': return to('settings', { section: 'spend' });
        case 'ai-routing': return to('settings', { section: 'engine' });
        case 'company':
            if (payload?.view === 'analytics' || payload?.metric) return to('company', { section: 'analytics' });
            if (payload?.section === 'library' && payload.view === 'decisions') return to('company', { section: 'work', view: 'history' });
    }
    return { moduleId, payload };
}
/** Windows saved before a merge reopen in their new home, once each. */
export function currentWindows<T extends { id: string; moduleId: string; poppedOut?: boolean; payload?: Record<string, string> }>(windows: T[]): T[] {
    const seen = new Set<string>();
    return windows.map(w => ({ ...w, ...workspaceTarget(w.moduleId, { payload: w.payload }) })).filter(w => {
        const key = SINGLE_WINDOWS.includes(w.moduleId) ? w.moduleId : w.moduleId + JSON.stringify(Object.entries(w.payload ?? {}).sort());
        if (!w.poppedOut && seen.has(key)) return false;
        seen.add(key);
        return true;
    });
}
/** On the web these are one window each: opening them again moves that window to the place asked for. */
export const SINGLE_WINDOWS = ['work', 'comms'];
export function companySection(section?: string): string {
    return ({ performance: 'analytics', team: 'people', setup: 'settings', connections: 'settings', activity: 'settings', about: 'library' } as Record<string, string>)[section ?? ''] ?? section ?? 'overview';
}

/** Old collection links still open their retained files and evidence. */
export function libraryCollection(view: string): string {
    if (['assets', 'research', 'resources'].includes(view)) return 'resources';
    return ['about', 'plan', 'voice', 'content'].includes(view) ? view : 'about';
}
