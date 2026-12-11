import { describe, expect, it } from 'vitest';
import { DEFAULT_LINK_SETTINGS, listingCostProblems, withLinkListingScope } from './linkSettings';
import { linkBuildingConfigSchema, linkBuildingDesign } from './templates/linkBuilding';
import { judgePrompt, type JudgeInput } from './opportunityPages';

const design = linkBuildingDesign(linkBuildingConfigSchema.parse({ projectId: 'project', schedule: {} }));
describe('link listing cost policy', () => {
    it('defaults to free discovery and manual submission', () => {
        expect(DEFAULT_LINK_SETTINGS).toEqual({ review: 'needed', listings: 'free_only', submission: 'manual' });
        expect(withLinkListingScope(design).instructions).toContain('Free listings only');
    });
    it('allows paid listings without the conflicting free-only instructions or payment permission', () => {
        const paid = withLinkListingScope(design, 'include_paid');
        expect(paid.instructions).toContain('free or paid, self-service');
        expect(paid.instructions).not.toContain('Exclude paid placements');
        expect(paid.instructions).not.toContain('no payment is required');
        expect(paid.instructions).not.toContain('no required payment');
        expect(paid.safeguards.join(' ')).not.toContain('Only free placements');
        expect(paid.instructions).toContain('Never pay');
        expect(paid.fields.map(field => field.key)).toContain('listing_price');
    });
    it('requires documented pricing when paid listings are allowed', () => {
        expect(listingCostProblems({ listing_cost: 'paid' }, [], 'free_only')).not.toHaveLength(0);
        expect(listingCostProblems({ listing_cost: 'paid', listing_price: '29 USD once', listing_cost_source: 'https://directory.org/prices' }, ['https://directory.org/prices'], 'include_paid')).toEqual([]);
        expect(listingCostProblems({ listing_cost: 'paid', listing_price: 'unknown' }, [], 'include_paid')).not.toHaveLength(0);
    });
    it('gives the independent eligibility reviewer the same cost policy', () => {
        const input: JudgeInput = { company: { name: 'Business' }, page: { url: 'https://directory.org', finalUrl: 'https://directory.org', title: 'Directory', description: '', text: 'Submit your business' }, home: null, claimedType: 'Directory' };
        expect(judgePrompt(input).system).toContain('required payment/exchange');
        const paid = judgePrompt({ ...input, allowPaid: true }).system;
        expect(paid).toContain('verified price, currency and payment terms');
        expect(paid).not.toContain('required payment/exchange');
        expect(paid).toContain('No payment is authorized');
    });
});
