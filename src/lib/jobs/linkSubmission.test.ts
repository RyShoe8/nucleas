import { describe, expect, it } from 'vitest';
import { linkSubmissionPacket, submissionPage, type LinkSubmissionSource } from './linkSubmission';

const opportunity: LinkSubmissionSource = {
    opportunityUrl: 'https://directory.example/add', targetUrl: 'https://frugalgambler.club/',
    values: { anchor_text: 'Frugal Gambler', submission_copy: 'Independent casino reviews and offer comparisons.', requirements: 'Free account. Listings are moderated.' },
    sources: ['https://directory.example/add'],
};

describe('link submission packets', () => {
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
