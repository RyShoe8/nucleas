import { expect, it } from 'vitest';
import { numericTokens, numericClaimWarnings } from './numericClaims';
it('ignores numbered-list markers and technical identifiers, while retaining actual measured amounts', () => {
    expect(numericTokens('1.\nRun 6b12811358b0b83bf63e1cff used gpt-6.2-sol and gemma-4-12B.')).toEqual([]);
    expect(numericTokens('Revenue $347.37 from 100 impressions.')).toEqual(['$347.37', '100 impression']);
    expect(numericClaimWarnings('Revenue $347.37.', ['Revenue $347.37.'])).toEqual([]);
    expect(numericClaimWarnings('Revenue $999.', ['Revenue $347.37.'])).toHaveLength(1);
});
