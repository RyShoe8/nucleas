import type { JobDesign } from './schema';
import type { PublicSubmissionResult } from '@/lib/submissions/publicForm';

export interface LinkSubmissionView {
    state: 'queued' | 'submitting' | 'manual' | 'needs_human' | 'uncertain' | 'submitted';
    message?: string;
    /** Nucleas stopped trying this directory; it does not wait on a person. */
    movedOn?: boolean;
    receipt?: PublicSubmissionResult;
    contact?: import('@/lib/submissions/contact').SubmissionContact;
}

export interface PreviousLinkSubmissionView {
    retryAllowedAt: string;
    retryAllowedBy: string | null;
    startedAt: string | null;
    finishedAt: string | null;
    submission: LinkSubmissionView;
}

export interface LinkBuildingSettings {
    submission: 'manual' | 'automatic';
    listings: 'free_only' | 'include_paid';
    /** How much a person checks: only when the bot truly needs them, or also before each listing is sent. */
    review: 'needed' | 'before_submit';
}
export const DEFAULT_LINK_SETTINGS: LinkBuildingSettings = { submission: 'manual', listings: 'free_only', review: 'needed' };

export function listingCostProblems(values: Record<string, unknown>, sources: string[], listings: LinkBuildingSettings['listings']): string[] {
    if (listings === 'free_only') return values.listing_cost === 'paid' ? ['This job allows free listings only. Replace the paid listing.'] : [];
    if (!['free', 'paid'].includes(String(values.listing_cost))) return ['Verify whether this listing is free or paid.'];
    if (typeof values.listing_cost_source !== 'string' || !sources.includes(values.listing_cost_source)) return ['Cite the official page verifying the selected listing price.'];
    if (values.listing_cost === 'paid' && (typeof values.listing_price !== 'string' || !/\d/.test(values.listing_price) || !/\b(?:USD|EUR|GBP|CAD|AUD|NZD|JPY|CHF|INR|BRL|MXN|SGD)\b/.test(values.listing_price) || !/once|one.time|per\b|\/\s*(?:mo|yr)|monthly|annually|yearly|lifetime|recurring/i.test(values.listing_price) || /unknown|not established|not verified/i.test(values.listing_price))) return ['Verify the paid listing’s amount, currency and payment terms before recommending it.'];
    return [];
}

/** This is research scope, never authorization to pay. Keep paid listings explicit at every stage. */
export function withLinkListingScope(design: JobDesign, listings: LinkBuildingSettings['listings'] = 'free_only'): JobDesign {
    if (design.skill !== 'link_building') return design;
    const fields: JobDesign['fields'] = [
        { key: 'listing_cost', label: 'Listing cost', type: 'text', required: false, description: 'free, paid, or unknown. Verify the exact option proposed, not an optional upgrade.' },
        { key: 'listing_price', label: 'Price and terms', type: 'text', required: false, description: 'Verified amount, currency and one-time/recurring terms, or Not established. Never guess.' },
        { key: 'listing_cost_source', label: 'Pricing source', type: 'url', required: false, description: 'Exact official pricing or submission URL opened this run. Include in sources.' },
    ];
    const allowPaid = listings === 'include_paid';
    const replace = (text: string) => allowPaid ? text
        .replace(/free, self-service/g, 'free or paid, self-service')
        .replace(/free, self-serve/g, 'free or paid, self-serve')
        .replace(/a paid placement, and/g, 'a link scheme, and')
        .replace(/Exclude paid placements, link exchanges/g, 'Exclude link exchanges')
        .replace(/no payment is required/g, 'the listing price and payment terms are verified')
        .replace(/no required payment/g, 'verified listing pricing and terms')
        .replace(/Only free placements; reject paid links, exchanges/g, 'Free or paid legitimate listings; reject exchanges')
        .replace(/a genuinely free option/g, 'a verified free or paid listing option')
        .replace(/a free linked listing/g, 'a free or paid linked listing')
        .replace(/actual free link-placement path/g, 'actual link-placement path and cost') : text;
    const policy = allowPaid
        ? 'LISTING COST POLICY: Include free and paid legitimate directory listings. Record listing_cost, exact listing_price (currency, one-time or recurring, conditions), and listing_cost_source. Prefer value and relevance; no paid ranking guarantees, link schemes or undisclosed sponsored links. Unknown pricing remains a review gap. Never pay, enter payment details, buy a subscription or accept commercial terms. Paid listings always require a person.'
        : 'LISTING COST POLICY: Free listings only. Record listing_cost=free and cite listing_cost_source proving the proposed option costs nothing. Paid upgrades may exist, but cannot be required. Missing pricing evidence is a review gap. Never pay or purchase anything.';
    return { ...design, instructions: `${replace(design.instructions)}\n\n${policy}`, whatCounts: design.whatCounts ? replace(design.whatCounts) : undefined,
        safeguards: design.safeguards.map(replace),
        fields: [...design.fields, ...fields.filter(field => !design.fields.some(existing => existing.key === field.key))] };
}
