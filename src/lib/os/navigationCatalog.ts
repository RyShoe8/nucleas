import { METRICS, subscriptionMetrics } from '@/lib/metrics/catalog';
/** Stored under their own key but shown, and opened, as the metric they replace. */
const internal = new Set(subscriptionMetrics.filter(m => m.replaces).map(m => m.key));
export const NAVIGATION_METRICS = METRICS.filter(m => !m.sensitive && !internal.has(m.key)).map(m => ({key:m.key,label:m.label,provider:m.provider}));
/** Shared semantic destinations. No user records, credentials or model-specific rules. */
export const COMPANY_SECTIONS = ['overview', 'analytics', 'work', 'people', 'library', 'about', 'settings', 'connections', 'activity'] as const;
export const NAVIGATION_CATALOG = [
    { id: 'company', title: 'Company', sections: {
        overview: 'Company home, readiness and a short performance pulse.',
        analytics: 'Live analytics and performance. Traffic, search impressions/clicks, revenue, email audience, leads, users, customers and bookings from connected sources. Actionable overview, date selection, searchable metrics and deeper charts. Not strategy documents.',
        work: 'Company responsibilities, schedules, active runs, results, approvals and blockers.',
        people: 'Virtual employees, assignments, human reviewers and guidance.',
        library: 'Saved marketing plans, brand Voice, content and research. Documents, not current performance.',
        about: 'Company knowledge, positioning, offering, audience and source evidence. Not live audience counts.',
        settings: 'Company details and configuration.', connections: 'Connect or manage provider accounts and data sources.', activity: 'Action history and receipts.',
    }, views: ['analytics'] },
    { id: 'work', title: 'Work', purpose: 'Responsibilities across companies, schedules, results and history.', views: ['review', 'history'] },
    { id: 'comms', title: 'Comms', purpose: 'Read and respond to personal email, shared company social messages and team chat, and join meetings. Not audience analytics.', views: ['email', 'meetings', 'setup'] },
    { id: 'meeting', title: 'Meetings', purpose: 'Start or join a live meeting with people and virtual teammates.' },
    { id: 'office', title: 'Office', purpose: 'Shared office scene and access to companies and staff.' },
    { id: 'companies', title: 'Companies', purpose: 'Choose an accessible company.' },
    { id: 'assistant', title: 'Ask Nucleas', purpose: 'Answers, comparisons, analysis, research, writing and new work.' },
    { id: 'content', title: 'Content', purpose: 'Articles, update posts and the game integrator.' },
    { id: 'marketing', title: 'Marketing', purpose: 'Marketing plan, email monitoring and brand assets.' },
    { id: 'brand-voice', title: 'Brand voice', purpose: 'Approved editorial persona and writing guidance.' },
    { id: 'building', title: 'Building', purpose: 'Code and website changes: plans, reviews and pull requests.' },
    { id: 'tools', title: 'Tools', purpose: 'Screenshots, screen recording and creative tools.' },
    { id: 'video', title: 'Video Studio', purpose: 'Video creation and editing.' },
    { id: 'audio', title: 'Audio Studio', purpose: 'Narration, music and sound.' },
    { id: 'animation', title: 'Animation Studio', purpose: 'Animated assets and GIFs.' },
    { id: 'three-d', title: '3D Studio', purpose: 'Import, inspect, transform, animate and export 3D models.' },
    { id: 'ai-spend', title: 'AI Spend', purpose: 'Recorded model usage and costs.' },
    { id: 'ai-budgets', title: 'AI Budgets', purpose: 'Spending limits, provider balances and alerts.' },
    { id: 'ai-routing', title: 'AI Engine', purpose: 'Model selection, credentials and benchmarks.' },
    { id: 'settings', title: 'Settings', purpose: 'Organization and personal settings.' },
] as const;

export function navigationContext(available?: readonly { id: string }[]): string {
    const allowed = available && new Set(available.map(a => a.id));
    return 'Nucleas screen capabilities (not evidence of a connected account or a metric value):\n' + NAVIGATION_CATALOG.filter(d => !allowed || allowed.has(d.id)).map(d =>
        `${d.id} (${d.title}): ${'sections' in d ? Object.entries(d.sections).map(([key, meaning]) => `${key}: ${meaning}`).join('; ') : d.purpose}${'views' in d ? ` Views: ${d.views.join(', ')}.` : ''}`
    ).join('\n') + ((!allowed || allowed.has('company')) ? '\nAnalytics metric targets (key: label, provider): ' + NAVIGATION_METRICS.map(m => `${m.key}: ${m.label} (${m.provider})`).join('; ') : '') + '\nData semantics: email contacts/audience come from the email provider; total contacts do not necessarily mean opted-in subscribers. Paying subscribers are recurring customers, not mailing-list contacts. Users may be free; customers can come from commerce or completed services. Use source labels, freshness and filters; never invent a count or treat missing data as zero. Knowledge documents do not establish current metrics.\nChoose the destination by the information or action needed, not matching words. For simple questions whose answer is displayed in an app, open the precise screen directly. For metrics use company section analytics, view analytics, and the relevant metric key. If company availability is supplied, prefer observed relevant data; explain an alternative as an alternative, never relabel contacts as paying or opted-in subscribers. Ask what is meant when two tracked meanings remain plausible. Use Ask for explanation, analysis across sources, research or work that a screen cannot fulfill. Opening a screen is not proof the requested data exists.';
}

export function navigationTargetError(app: string, section?: string, view?: string): string | null {
    const entry = NAVIGATION_CATALOG.find(d => d.id === app);
    if (section && (!entry || !('sections' in entry) || !Object.hasOwn(entry.sections, section))) return `Unknown section "${section}" for ${app}.`;
    if (view && (!entry || !('views' in entry) || !(entry.views as readonly string[]).includes(view))) return `Unknown view "${view}" for ${app}.`;
    return null;
}
