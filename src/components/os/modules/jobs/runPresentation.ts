import type { JobRunView } from './JobPrimitives';

/** The whole reason, tidied: never cut short, so people see everything that went wrong. */
function brief(text: string) {
    return text.replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
}

/** Summarize recorded actions and checks without relying on the rejected draft's claims. */
export function failedRunSummary(run: JobRunView) {
    if (run.status !== 'failed') return null;
    const progress = run.progress ?? [];
    const issues = run.issues ?? [];
    const error = run.error?.trim() ?? '';
    const generic = /^No verified link-building opportunity found/i.test(error);
    const issue = issues.find(i => i.record >= 0 && i.problem.trim()) ?? issues.find(i => i.problem.trim());
    const problem = issue?.problem ?? '';
    const mismatch = problem.match(/^None of the passages quoted as evidence appear on (https?:\/\/\S+)/i);
    let host = '';
    try {
        const url = mismatch?.[1] ?? run.output?.records[issue?.record ?? 0]?.values.opportunity_url;
        if (typeof url === 'string') host = new URL(url).hostname.replace(/^www\./i, '');
    } catch { /* A malformed candidate URL is not a verified destination. */ }

    let reason = error;
    if (generic || !error) {
        if (mismatch) reason = `None of the supporting quotes matched the text Nucleas read on ${host || 'the opportunity page'}.`;
        else if (/relevance evidence quotes nothing/i.test(problem)) reason = 'The recommendation lacked a direct quote from the opportunity page.';
        else reason = problem || run.review?.notes || error;
    }
    const actions: string[] = [];
    const sites = new Set<string>();
    let searched = false;
    let siteSearch = '';
    let retried = false;
    for (const step of progress) {
        const site = step.match(/^(?:Reading|Opening) ([\w.-]+\.[a-z]{2,})(?: in a browser)?$/i)?.[1];
        if (site) sites.add(site.toLowerCase().replace(/^www\./, ''));
        if (step.startsWith('Searching the web for')) {
            searched = true;
            const query = step.match(/site:([\w.-]+)\s+"([\p{L}\d .&'-]{1,48})"/iu);
            if (host && query?.[1].toLowerCase().replace(/^www\./, '') === host) siteSearch = query[2];
        }
        if (step.startsWith('Re-researching with')) retried = true;
    }
    if (searched) actions.push(siteSearch ? `searched for “${siteSearch}” on ${host}` : 'searched the web');
    if (sites.size) {
        const names = [...sites];
        if (sites.has(host)) {
            names.splice(names.indexOf(host), 1);
            names.unshift(host);
        }
        if (siteSearch && sites.size === 1 && sites.has(host)) actions.push('checked the site');
        else actions.push(`checked ${names.slice(0, 2).join(' and ')}${sites.size > 2 ? ` plus ${sites.size - 2} more` : ''}`);
    } else if (run.researchProgress?.opened) {
        const count = run.researchProgress.opened;
        actions.push(`checked ${count} site${count === 1 ? '' : 's'}`);
    }
    if (retried) actions.push('retried the research');
    if (progress.some(step => step.startsWith('Fixing the result format'))) actions.push('retried formatting');
    if (!actions.length && run.modelPath?.length) {
        const last = run.modelPath[run.modelPath.length - 1];
        actions.push(`attempted ${last.stage === 'plan' ? 'planning' : last.stage === 'review' ? 'review' : 'the task'} with ${last.model}`);
    }
    const tried = actions.length ? new Intl.ListFormat('en').format(actions) : '';
    return { reason: brief(reason || 'No specific failure reason was recorded.'), tried: tried ? tried[0].toUpperCase() + tried.slice(1) + '.' : '' };
}

/** Follow the run returned by the server, including a failure that finishes before the next poll. */
export function requestedRunNotice(run: JobRunView | undefined): string {
    if (!run) return 'The new run was requested. Refreshing its saved status…';
    if (run.status === 'running') return `New run · ${run.progressState.label || 'Preparing the run'}`;
    if (run.status === 'failed') return failedRunSummary(run)!.reason;
    if (run.status === 'needs_review') return 'The new run finished. Its result is ready for review below.';
    if (run.status === 'completed') return `Check completed${run.finishedAt ? ` at ${new Date(run.finishedAt).toLocaleString()}` : ''}.${run.output?.summary ? ` ${run.output.summary}` : ' Its result is shown below.'}`;
    return 'The new run was declined. Its record remains in history.';
}
