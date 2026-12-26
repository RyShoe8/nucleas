import { expect, it } from 'vitest';
import { evidenceOnlyLinkFailure, mergeLinkRepair, isLinkResearchProgress, linkRetryBrief, reviewStoppedReason, ruledOutBrief, ruledOutReason } from './linkRetry';

it('treats a paid-only directory exclusion as completed research, not a failed job', () => {
  expect(isLinkResearchProgress({ excluded: 1, unresolvedCandidates: 0, executionBlock: null, issues: [{ field: 'opportunity_url', problem: 'Independent page check failed: free listings are suspended.' }] })).toBe(true);
});
it('treats a completed search with no qualified records as progress, without inventing exclusions', () => {
  const state = { excluded: 0, completedSearch: true, unresolvedCandidates: 0, executionBlock: null, issues: [{ record: -1, problem: 'The run produced no records.' }] };
  expect(isLinkResearchProgress(state)).toBe(true);
  expect(isLinkResearchProgress({ ...state, completedSearch: false })).toBe(false);
  expect(isLinkResearchProgress({ ...state, executionBlock: 'Budget unavailable' })).toBe(false);
  expect(isLinkResearchProgress({ ...state, issues: [{ problem: 'Eligibility review did not complete' }] })).toBe(false);
});
it.each(['format', 'execution'])('does not hide a %s failure behind an earlier exclusion', field => {
  expect(isLinkResearchProgress({ excluded: 1, unresolvedCandidates: 0, executionBlock: null, issues: [{ field, problem: 'Could not finish' }] })).toBe(false);
});
it('preserves real provider failures, unresolved candidates and incomplete reviews', () => {
  const base = { excluded: 1, unresolvedCandidates: 0, executionBlock: null, issues: [] };
  expect(isLinkResearchProgress({ ...base, executionBlock: 'Provider unavailable' })).toBe(false);
  expect(isLinkResearchProgress({ ...base, unresolvedCandidates: 1 })).toBe(false);
  expect(isLinkResearchProgress({ ...base, issues: [{ problem: 'Eligibility review did not complete' }] })).toBe(false);
  expect(isLinkResearchProgress({ ...base, excluded: 0 })).toBe(false);
});

it.each([
  'The curated portal shows no free submission path for external listings.',
  'The reviewed pages show no submission form or instructions for adding a listing.',
  'No public submission path was verified after following the listing documentation.',
])('pivots after a completed eligibility review: %s', reason => {
  const issues = [{ problem: `Eligibility is unverified for https://example.com/: ${reason}` }];
  expect(evidenceOnlyLinkFailure(issues)).toBe(false);
  expect(linkRetryBrief(issues)).toContain('different eligible opportunity');
});

it('repairs missing evidence without discarding a potentially valid placement', () => {
  const issues = [{ problem: 'The relevance evidence quotes nothing from the opportunity page. Include at least one exact quotation (25+ characters, in double quotes) copied from that page.' }];
  expect(evidenceOnlyLinkFailure(issues)).toBe(true);
  expect(linkRetryBrief(issues)).toContain('SAME candidate page');
  expect(linkRetryBrief(issues)).toContain('Do not invent quotations');
});
it('replaces prohibited or unavailable placements even when evidence also failed', () => {
  const issues = [{ problem: 'None of the passages quoted as evidence appear on https://example.com/.' }, { problem: 'Independent page check failed: gambling content is prohibited.' }];
  expect(evidenceOnlyLinkFailure(issues)).toBe(false);
  expect(linkRetryBrief(issues)).toContain('different eligible opportunity');
  expect(evidenceOnlyLinkFailure([])).toBe(false);
});
it('repairs incomplete recommendation fields before discarding the candidate', () => {
  const issues = ['Why now is missing.', 'Relevance score is not a valid number.',
    'No source link for this record.', 'Direct audience/topic relevance must score at least 75/100.'].map(problem => ({ problem }));
  expect(evidenceOnlyLinkFailure(issues)).toBe(true);
  expect(linkRetryBrief(issues)).toContain('exact required field keys');
  expect(evidenceOnlyLinkFailure([{ problem: 'Direct audience/topic relevance must score at least 75/100.' }])).toBe(false);
  expect(evidenceOnlyLinkFailure([...issues, { problem: 'Independent page check failed: affiliate sites are prohibited.' }])).toBe(false);
});
it('replaces a record that never named an opportunity page, since there is nothing to reopen', () => {
  const issues = ['Opportunity is missing.', 'No source link for this record.', 'The recommendation has no opportunity page address.'].map(problem => ({ problem }));
  expect(evidenceOnlyLinkFailure(issues)).toBe(false);
  expect(linkRetryBrief(issues)).toContain('different eligible opportunity');
  // A cited source still points at the page, so the candidate can be repaired.
  expect(evidenceOnlyLinkFailure(issues.filter(({ problem }) => !/source link/.test(problem)))).toBe(true);
});
it('names the exact field keys next to the labels the checks report', () => {
  const brief = linkRetryBrief([{ field: 'strategic_reason', problem: 'Why now is missing.' }, { field: 'format', problem: 'The replacement was not valid result JSON.' }], ['strategic_reason', 'opportunity_url']);
  expect(brief).toContain('Why now is missing. (key: strategic_reason)');
  expect(brief).not.toContain('(key: format)');
  expect(brief).toContain('Use exactly these keys in each record\'s "values": strategic_reason, opportunity_url.');
});
it('retains the candidate when a reviewer outage accompanies repairable evidence errors', () => {
  const issues = [
    { problem: 'Required assets is not a valid list.', field: 'submission_assets' },
    { problem: 'The relevance evidence quotes nothing from the opportunity page.' },
    { problem: 'Eligibility review did not complete for https://example.com/submit; do not recommend it until the submission path is verified.' },
  ];
  expect(evidenceOnlyLinkFailure(issues)).toBe(true);
  const brief = linkRetryBrief(issues, [
    { key: 'opportunity_url', type: 'url', required: true },
    { key: 'submission_assets', type: 'list', required: false },
    { key: 'listing_cost_source', type: 'url', required: false },
  ]);
  expect(brief).toContain('SAME candidate');
  expect(brief).toContain('opportunity_url, submission_assets, listing_cost_source');
  expect(brief).toContain('submission_assets: list (optional)');
  expect(brief).toContain('JSON arrays');
  expect(evidenceOnlyLinkFailure([...issues, { problem: 'Independent page check failed: gambling content is prohibited.' }])).toBe(false);
});
it('investigates missing submission evidence on the same site before replacing a candidate', () => {
  const issues = [{ problem: "Eligibility is unverified for https://directory.example/: The homepage only shows Sign up." }];
  expect(evidenceOnlyLinkFailure(issues)).toBe(true);
  const brief = linkRetryBrief(issues);
  expect(brief).toContain('SAME candidate');
  expect(brief).toContain('Follow actual site links');
  expect(brief).toContain('listing_cost_source');
  expect(evidenceOnlyLinkFailure([...issues, { problem: 'Independent page check failed: this category only accepts local licensed services.' }])).toBe(false);
});

// 12/4 PlayBound run: a tech news site kept being "repaired" for 8 calls after the reviewer found no submission path.
it.each([
  'The Web Tools section shows editorial articles, and the only visible form is site search, so the page does not establish a free way for PlayBound to submit a listing with a link.',
  'The Web Tools section shows editorial articles, and the only visible form is for search, so the page does not establish a free way for PlayBound to submit a listing with a link.',
])('rules out a candidate whose review found no placement path: %s', reason => {
  const problem = `Eligibility is unverified for https://www.whatsnewonthenet.com/: ${reason}`;
  expect(evidenceOnlyLinkFailure([{ problem }])).toBe(false);
  expect(ruledOutReason([problem], false)).toBe(problem);
});
it('rules out a candidate whose review is still unverified after a repair, but not the first time', () => {
  const problem = 'Eligibility is unverified for https://example.com/: pricing for the free tier is not shown.';
  expect(ruledOutReason([problem], false)).toBeNull();
  expect(ruledOutReason([problem], true)).toBe(problem);
});
it('rules out failed, excluded and repeated candidates, but not evidence gaps', () => {
  expect(ruledOutReason(['Independent page check failed for https://a.com/: news site.'], false)).toMatch(/failed/);
  expect(ruledOutReason(['https://a.com/ is excluded for this company: paid only'], false)).toMatch(/excluded/);
  expect(ruledOutReason(['https://a.com/ repeats a submitted placement for this company.'], false)).toMatch(/repeats/);
  expect(ruledOutReason(['The relevance evidence quotes nothing from the opportunity page.'], true)).toBeNull();
});
it('tells the next attempt which sites are on the do-not-use list', () => {
  expect(ruledOutBrief([])).toBe('');
  const brief = ruledOutBrief([{ url: 'https://www.whatsnewonthenet.com/', reason: 'Independent page check failed: news site, no form.' }]);
  expect(brief).toContain('https://www.whatsnewonthenet.com/');
  expect(brief).toContain('next directory-queue lead');
});

it('repairs requested fields without replacing supported copy or borrowing evidence from another page', () => {
  const original = { values: { opportunity_url: 'https://directory.test/app', submission_copy: 'Approved description' }, sources: ['https://directory.test/terms'] };
  const revised = { values: { ...original.values, submission_copy: 'Unrequested rewrite', relevance_evidence: 'An exact passage.' }, sources: ['https://directory.test/app'] };
  const same = mergeLinkRepair(original, revised, ['relevance_evidence']);
  expect(same.values).toMatchObject({ submission_copy: 'Approved description', relevance_evidence: 'An exact passage.' });
  expect(same.sources).toContain('https://directory.test/terms');
  const other = { ...revised, values: { opportunity_url: 'https://directory.test/another' } };
  expect(mergeLinkRepair(original, other, ['relevance_evidence'])).toBe(other);
});

it('says in full why the eligibility review stopped', () => {
  const refusal = 'AI budget cannot reserve $2.00: $1.67 available, $97.33 spent and $26.00 held for unconfirmed usage, within a $125.00 monthly limit. Check AI spending and outstanding reservations.';
  const reason = reviewStoppedReason([{ stage: 'review', error: 'Older failure' }, { stage: 'review', error: refusal }, { stage: 'work', error: 'Unrelated' }]);
  expect(reason).toContain(refusal);
  expect(reason).not.toMatch(/Older failure|Unrelated|Models used/);
  expect(reviewStoppedReason([])).toContain('No model was available');
});
