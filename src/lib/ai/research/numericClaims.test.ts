import { expect, it } from 'vitest';
import { numericTokens, numericClaimWarnings } from './numericClaims';
it('ignores numbered-list markers and technical identifiers, while retaining actual measured amounts', () => {
    expect(numericTokens('1.\nRun 6b12811358b0b83bf63e1cff used gpt-6.2-sol and gemma-4-12B.')).toEqual([]);
    expect(numericTokens('Revenue $347.37 from 100 impressions.')).toEqual(['$347.37', '100 impression']);
    expect(numericClaimWarnings('Revenue $347.37.', ['Revenue $347.37.'])).toEqual([]);
    expect(numericClaimWarnings('Revenue $999.', ['Revenue $347.37.'])).toHaveLength(1);
});
it('compares ISO and prose UTC timestamps without losing changed dates or times', () => {
    expect(numericTokens('Run at 2026-12-04T14:42:57.098Z')).toEqual(numericTokens('Run at 2026-12-04 14:42:57 UTC'));
    expect(numericTokens('2026-12-04T14:42:57Z')).not.toEqual(numericTokens('2026-12-05T14:42:57Z'));
    expect(numericTokens('2026-12-04T14:42:57Z')).not.toEqual(numericTokens('2026-12-04T14:42:58Z'));
    expect(numericTokens('2026-12-04')).not.toEqual(numericTokens('2026-12-05'));
});
it('ignores saved-record array indexes but retains numeric values and retry counts', () => {
    expect(numericTokens('> saved.diagnostic.run.models.3.outcome: Returned a reply that failed format validation.')).toEqual([]);
    expect(numericTokens('saved.diagnostic.run.gaps.4: Feed URL is null.')).toEqual([]);
    expect(numericTokens('saved.diagnostic.run.models.3.cost: $0.32')).toEqual(['$0.32']);
    expect(numericTokens('Prospect search retry 1 of 3')).toEqual(['1', '3']);
});
