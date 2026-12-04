import { expect, it } from 'vitest';
import { evidenceOnlyLinkFailure, linkRetryBrief } from './linkRetry';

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
