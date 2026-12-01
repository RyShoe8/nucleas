import { describe, expect, it } from 'vitest';
import { isBackgroundCollectionRequest } from './publicSubmission';

describe('submission network diagnostics', () => {
    const page = 'https://directory.example/submit', action = 'https://directory.example/new';
    it.each([
        'https://www.google.com/g/collect',
        'https://www.google-analytics.com/g/collect',
        'https://region1.google-analytics.com/g/collect',
        'https://www.googletagmanager.com/j/collect',
        'https://directory.example/g/collect',
    ])('identifies background collection noise at %s', url => {
        expect(isBackgroundCollectionRequest(url, page, action)).toBe(true);
    });
    it.each([
        'https://unknown.example/g/collect',
        'https://notgoogle.com/g/collect',
        'https://google.com.example/g/collect',
        'https://www.google.com/submission',
        'https://directory.example/collect',
    ])('keeps unsupported writes visible at %s', url => {
        expect(isBackgroundCollectionRequest(url, page, action)).toBe(false);
    });
    it('never hides the selected form action even when its path resembles analytics', () => {
        expect(isBackgroundCollectionRequest('https://directory.example/g/collect?v=2', page, 'https://directory.example/g/collect')).toBe(false);
    });
});
