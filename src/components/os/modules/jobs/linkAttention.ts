import type { JobRunView } from '@/lib/jobs/jobs';
import type { LinkOpportunityView } from '@/lib/jobs/linkOpportunities';

/** Submitted placements wait on the destination; saved placements were deliberately deferred. */
export function linkNeedsAction(status: string): boolean {
    return status === 'recommended' || status === 'approved';
}

export function opportunityInView(opportunity: LinkOpportunityView, view: 'current' | 'saved' | 'history', focus: { runId?: string; focusId?: string } = {}): boolean {
    if (opportunity.id === focus.focusId) return true;
    if (view === 'saved') return opportunity.status === 'saved';
    if (view === 'history') return !linkNeedsAction(opportunity.status) && opportunity.status !== 'saved';
    return linkNeedsAction(opportunity.status) && (!focus.runId || opportunity.runId === focus.runId);
}

/** A failed research retry may concern a different candidate. Never attach its field errors to this snapshot. */
export function opportunityEvidence(run: JobRunView, opportunity: LinkOpportunityView): JobRunView {
    const index = run.output?.records.findIndex(record => record.values.opportunity_url === opportunity.opportunityUrl) ?? -1;
    return { ...run, error: null, review: index >= 0 ? run.review : null, quality: index >= 0 ? run.quality : undefined,
        issues: index >= 0 ? run.issues.filter(issue => issue.record === index || issue.record < 0).map(issue => ({ ...issue, record: issue.record < 0 ? issue.record : 0 })) : [],
        output: { summary: '', records: [{ values: opportunity.values, sources: opportunity.sources }], gaps: index >= 0 ? run.output?.gaps ?? [] : [] },
    };
}
