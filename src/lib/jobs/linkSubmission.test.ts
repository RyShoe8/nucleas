import { describe, expect, it } from 'vitest';
import { linkSubmissionPacket, manualSubmissionPage, submissionPage, type LinkSubmissionSource } from './linkSubmission';

const opportunity: LinkSubmissionSource = {
    opportunityUrl: 'https://directory.example/add', targetUrl: 'https://frugalgambler.club/',
    values: { anchor_text: 'Frugal Gambler', submission_copy: 'Independent casino reviews and offer comparisons.', requirements: 'Free account. Listings are moderated.' },
    sources: ['https://directory.example/add'],
};

describe('link submission packets', () => {
    it('keeps directions out of saved entries and copyable values', () => {
        const packet = linkSubmissionPacket('Business', { ...opportunity, values: { ...opportunity.values,
            submission_fields: ['Startup: Business', 'App Store: Leave blank.', 'Country: Leave blank; unverified.', 'Screenshot: Attach a current Business homepage screenshot.'],
        } });
        expect(packet.fields).toEqual([{label:'Startup', value:'Business'}]);
        expect(packet.entryText).not.toMatch(/leave blank|attach a current/i);
    });
    it('opens the last observed same-site form without treating an arbitrary URL as a resumable session', () => {
        const page = 'https://directory.example/add';
        expect(manualSubmissionPage(page, 'https://directory.example/details?website=example.org')).toBe('https://directory.example/details?website=example.org');
        for (const url of ['https://other.example/', 'javascript:alert(1)', 'https://user:password@directory.example/']) expect(manualSubmissionPage(page, url)).toBe(page);
        expect(manualSubmissionPage(null, 'https://directory.example/')).toBeNull();
    });
    it('overrides captured and labeled emails while retaining descriptions in manual copy', () => {
        const packet = linkSubmissionPacket('Business', { ...opportunity, values: { ...opportunity.values,
            submission_fields: [{ label: 'E-mail address', value: 'old@business.org' }],
            submission_copy: 'Company name: Business Contact email: guessed@business.org Description: Useful tools.',
        } }, 'listings@business.org');
        expect(packet.fields).toContainEqual({ label: 'E-mail address', value: 'listings@business.org' });
        expect(packet.copy).toContain('Contact email:\nlistings@business.org');
        expect(packet.description).toBe('Useful tools.');
        expect(packet.entryText).toContain('Description:\nUseful tools.');
        expect(packet.plainText).not.toMatch(/old@|guessed@/);
        const plain = linkSubmissionPacket('Business', opportunity, 'listings@business.org');
        expect(plain.description).toBe(opportunity.values.submission_copy);
        expect(plain.entryText).toContain('Description:\nIndependent casino reviews');
        expect(plain.fields).toContainEqual({ label: 'Contact email', value: 'listings@business.org' });
        const withoutDescription = linkSubmissionPacket('Business', { ...opportunity, values: { submission_copy: 'Company name: Business Contact email: old@business.org' } }, 'listings@business.org');
        expect(withoutDescription.description).not.toContain('old@');
    });
    it.each(['contactEmail', 'email_address', 'EmailAddress', 'Work e-mail'])('replaces the older %s field without leaving a second address to copy', label => {
        const packet = linkSubmissionPacket('Business', { ...opportunity, values: { ...opportunity.values, submission_fields: [{ label, value: 'old@business.org' }] } }, 'listings@business.org');
        expect(packet.fields).toEqual([{ label, value: 'listings@business.org' }]);
        expect(packet.entryText).not.toContain('old@');
    });
    it('turns the saved one-paragraph entry into copyable fields and sends only the description to form description inputs', () => {
        const raw = 'Product name: Frugal Gambler Website: https://frugalgambler.club/ Tagline: Track daily bonuses. Description: Rewards, alerts and analytics. Free to join. Suggested primary category: Sweepstakes. Comparable product: Beat the Spin.';
        const packet = linkSubmissionPacket('Frugal Gambler', { ...opportunity, values: { ...opportunity.values, submission_copy: raw } });
        expect(packet.fields).toEqual([
            { label: 'Product name', value: 'Frugal Gambler' }, { label: 'Website', value: 'https://frugalgambler.club/' },
            { label: 'Tagline', value: 'Track daily bonuses.' }, { label: 'Description', value: 'Rewards, alerts and analytics. Free to join.' },
            { label: 'Suggested primary category', value: 'Sweepstakes.' }, { label: 'Comparable product', value: 'Beat the Spin.' },
        ]);
        expect(packet.description).toBe('Rewards, alerts and analytics. Free to join.');
        expect(packet.entryText).toContain('Tagline:\nTrack daily bonuses.\n\nDescription:');
        expect(packet.entryText).not.toContain('Sources');
        expect(packet.separateCopy).toBe(false);
    });

    it('makes old recommendations usable without inventing destination fields or missing contacts', () => {
        const packet = linkSubmissionPacket('Frugal Gambler', opportunity);
        expect(packet.page).toBe(opportunity.opportunityUrl);
        expect(packet.copy).toBe(opportunity.values.submission_copy);
        expect(packet.fields).toContainEqual({ label: 'Website link', value: opportunity.targetUrl });
        expect(packet.missing.join(' ')).toContain('Destination-specific fields were not captured');
        expect(packet.plainText).toContain('Free account. Listings are moderated.');
        expect(packet.plainText).not.toContain('info@');
        expect(opportunity.values).not.toHaveProperty('submission_fields');
    });

    it('preserves form labels, blank required values, steps, assets and citations', () => {
        const packet = linkSubmissionPacket('Frugal Gambler', {
            ...opportunity,
            values: { ...opportunity.values,
                submission_url: 'https://directory.example/listing/new',
                submission_fields: ['Listing name: Frugal Gambler', { label: 'Contact email', value: '' }, 'Website: https://frugalgambler.club/'],
                submission_steps: ['Sign in to your free account.', 'Choose the documented category.'],
                submission_assets: ['Logo: https://frugalgambler.club/logo.png'],
                submission_missing: ['Supply your public business contact email.'],
            },
            sources: [...opportunity.sources, 'https://directory.example/listing/new'],
        });
        expect(packet.page).toBe('https://directory.example/listing/new');
        expect(packet.fields[2]).toEqual({ label: 'Website', value: 'https://frugalgambler.club/' });
        expect(packet.missing).toContain('Contact email: needs your input.');
        expect(packet.plainText).toContain('2. Choose the documented category.');
        expect(packet.plainText).toContain('Logo: https://frugalgambler.club/logo.png');
    });

    it('does not open invented form URLs or executable URLs', () => {
        for (const url of ['https://directory.example/guessed-form', 'javascript:alert(1)', 'https://user:password@directory.example/form']) {
            const packet = linkSubmissionPacket('Frugal Gambler', { ...opportunity, values: { ...opportunity.values, submission_url: url } });
            expect(packet.page).toBe(opportunity.opportunityUrl);
            expect(packet.missing.join(' ')).toContain('not supported by the saved citations');
        }
        expect(submissionPage('javascript:alert(1)')).toBeNull();
        expect(linkSubmissionPacket('Company', { ...opportunity, opportunityUrl: 'javascript:alert(1)' }).page).toBeNull();
    });

    it('flags incomplete packets instead of claiming they are ready', () => {
        const packet = linkSubmissionPacket('Company', { ...opportunity, values: {}, sources: [] });
        expect(packet.missing.join(' ')).toContain('Submission text was not saved');
        expect(packet.missing.join(' ')).toContain('requirements were not saved');
    });
});
